// What the service does with links: the desktop app creates them, fills them
// with files, publishes, replaces and revokes them; a client opens them.
//
// A link is published in revisions. The files of a revision are uploaded
// under their own prefix and only become what the client sees when the
// revision is published, so an upload cut short never shows, and replacing
// the content of a link never leaves it half old and half new.

import { randomUUID } from 'node:crypto'
import { FILE_TYPES, MAX_FILE_BYTES, SNAPSHOT_FILE, type ListedShare, type PublishBody, type PublishedShare } from './contract.ts'
import { accessCookie, accessIsValid, hashPin, newToken, pinMatches, sha256, signAccess } from './security.ts'
import { revisionPrefix, sharePrefix, type Organization, type Pending, type Runtime, type ShareRecord } from './stores.ts'

/** A refusal with the HTTP status it travels as. */
export class ApiError extends Error {
  constructor(
    readonly status: 400 | 401 | 404 | 409 | 413 | 423,
    readonly code: string,
    message: string,
    readonly details: Record<string, number> = {},
  ) {
    super(message)
  }
}

const DAY_MS = 86_400_000
/** Wrong PINs in a row before the link locks, and for how long. */
export const PIN_ATTEMPTS = 5
export const PIN_LOCK_MS = 15 * 60_000
/** How long a browser stays in after typing the PIN. */
export const ACCESS_MS = 12 * 3_600_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TOKEN = /^[A-Za-z0-9_-]{22}$/
/** Link previews (WhatsApp and the like) fetch the page too: they are not the client opening it. */
const PREVIEW_BOTS = /whatsapp|facebookexternalhit|twitterbot|slackbot|telegrambot|discordbot|linkedinbot|skypeuripreview|googlebot|bingbot|applebot/i

const notFound = () => new ApiError(404, 'not_found', 'That link does not exist.')
const encode = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value))

/** What opening a link finds. */
export type Opened =
  | { state: 'not_found' }
  | { state: 'revoked' | 'expired'; share: ShareRecord }
  | { state: 'pin'; share: ShareRecord; lockedUntil: Date | null }
  | { state: 'ok'; share: ShareRecord }

type CookieReader = (name: string) => string | undefined

export function shareService(rt: Runtime) {
  async function authenticate(authorization: string | undefined): Promise<Organization> {
    const key = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1]
    const organization = key ? await rt.store.organizationByKeyHash(sha256(key)) : null
    if (!organization || organization.disabledAt) throw new ApiError(401, 'unauthorized', 'Unknown or disabled key.')
    return organization
  }

  /** A link of this organization that can still be worked on. */
  async function owned(organization: Organization, id: string): Promise<ShareRecord> {
    const share = UUID.test(id) ? await rt.store.shareById(id) : null
    if (!share || share.orgId !== organization.id || share.status === 'revoked') throw notFound()
    return share
  }

  function pendingOf(body: PublishBody, revision: number): Pending {
    return {
      revision,
      files: {},
      projectName: body.projectName,
      clientName: body.clientName,
      locale: body.locale,
      expiresAt: new Date(rt.now().getTime() + body.expiresInDays * DAY_MS).toISOString(),
      pinHash: body.pin ? hashPin(body.pin) : null,
      appVersion: body.appVersion,
      engineVersion: body.engineVersion,
      schemaVersion: body.snapshot.schemaVersion,
    }
  }

  async function create(organization: Organization, body: PublishBody, origin: string): Promise<PublishedShare> {
    const id = randomUUID()
    const token = newToken()
    const now = rt.now()
    const pending = pendingOf(body, 1)
    await rt.files.put(revisionPrefix(id, 1) + SNAPSHOT_FILE, encode(body.snapshot), 'application/json')
    await rt.store.insertShare({
      id,
      orgId: organization.id,
      projectId: body.projectId,
      projectName: body.projectName,
      clientName: body.clientName,
      createdBy: body.createdBy,
      tokenHash: sha256(token),
      pinHash: pending.pinHash,
      status: 'draft',
      revision: 0,
      files: {},
      pending,
      locale: body.locale,
      expiresAt: new Date(pending.expiresAt),
      createdAt: now,
      updatedAt: now,
      appVersion: body.appVersion,
      engineVersion: body.engineVersion,
      schemaVersion: body.snapshot.schemaVersion,
      views: 0,
      lastViewedAt: null,
      pinFailures: 0,
      pinLockedUntil: null,
    })
    return { id, url: `${origin}/s/${token}`, expiresAt: pending.expiresAt, revision: 1 }
  }

  /** Starts a new revision of a link; the live one keeps showing until this one is published. */
  async function replace(organization: Organization, id: string, body: PublishBody): Promise<PublishedShare> {
    const share = await owned(organization, id)
    // An upload that was never finished is thrown away.
    if (share.pending && share.pending.revision !== share.revision) await rt.files.deletePrefix(revisionPrefix(id, share.pending.revision))
    const pending = pendingOf(body, Math.max(share.revision, share.pending?.revision ?? 0) + 1)
    await rt.files.put(revisionPrefix(id, pending.revision) + SNAPSHOT_FILE, encode(body.snapshot), 'application/json')
    await rt.store.updateShare(id, { pending, updatedAt: rt.now() })
    return { id, expiresAt: pending.expiresAt, revision: pending.revision }
  }

  /** Adds a file to the revision being uploaded. The app sends them one after another. */
  async function putFile(organization: Organization, id: string, name: string, revision: number, bytes: Uint8Array): Promise<void> {
    const contentType = FILE_TYPES[name]
    if (!contentType) throw new ApiError(400, 'unknown_file', `“${name}” is not a file a link carries.`)
    if (bytes.byteLength === 0) throw new ApiError(400, 'empty_file', 'The file is empty.')
    if (bytes.byteLength > MAX_FILE_BYTES) throw new ApiError(413, 'file_too_large', `A file may be up to ${MAX_FILE_BYTES / 1e6} MB.`)
    const share = await owned(organization, id)
    const pending = share.pending
    if (!pending || pending.revision !== revision) throw new ApiError(409, 'stale_revision', 'That revision is not the one being uploaded.')
    await rt.files.put(revisionPrefix(id, revision) + name, bytes, contentType)
    pending.files[name] = { size: bytes.byteLength, contentType }
    await rt.store.updateShare(id, { pending })
  }

  /** Makes the uploaded revision the one the client sees. */
  async function publish(organization: Organization, id: string, revision: number): Promise<PublishedShare> {
    const share = await owned(organization, id)
    const pending = share.pending
    if (!pending || pending.revision !== revision) throw new ApiError(409, 'stale_revision', 'That revision is not the one being uploaded.')
    const previous = share.revision
    await rt.store.updateShare(id, {
      status: 'active',
      revision: pending.revision,
      files: pending.files,
      pending: null,
      projectName: pending.projectName,
      clientName: pending.clientName,
      locale: pending.locale,
      expiresAt: new Date(pending.expiresAt),
      pinHash: pending.pinHash,
      pinFailures: 0,
      pinLockedUntil: null,
      appVersion: pending.appVersion,
      engineVersion: pending.engineVersion,
      schemaVersion: pending.schemaVersion,
      updatedAt: rt.now(),
    })
    if (previous > 0 && previous !== pending.revision) await rt.files.deletePrefix(revisionPrefix(id, previous))
    return { id, expiresAt: pending.expiresAt, revision: pending.revision }
  }

  async function list(organization: Organization, projectId: string): Promise<ListedShare[]> {
    const now = rt.now()
    const shares = await rt.store.sharesOfProject(organization.id, projectId)
    // A link whose first upload never finished was never a link.
    return shares
      .filter((s) => s.status !== 'draft')
      .map((s) => ({
        id: s.id,
        status: s.status === 'revoked' ? 'revoked' : s.expiresAt <= now ? 'expired' : 'active',
        expiresAt: s.expiresAt.toISOString(),
        revision: s.revision,
        views: s.views,
        lastViewedAt: s.lastViewedAt?.toISOString() ?? null,
      }))
  }

  /** The link stops opening and its files are deleted; the record stays as the trace of it. */
  async function revoke(organization: Organization, id: string): Promise<void> {
    await owned(organization, id)
    await rt.store.updateShare(id, { status: 'revoked', pending: null, files: {}, updatedAt: rt.now() })
    await rt.files.deletePrefix(sharePrefix(id))
  }

  /** Looks a link up by its token and decides whether this browser may see it. */
  async function find(token: string, cookie: CookieReader): Promise<Opened> {
    const share = TOKEN.test(token) ? await rt.store.shareByTokenHash(sha256(token)) : null
    if (!share || share.status === 'draft') return { state: 'not_found' }
    if (share.status === 'revoked') return { state: 'revoked', share }
    const now = rt.now()
    if (share.expiresAt <= now) return { state: 'expired', share }
    if (share.pinHash && !accessIsValid(rt.cookieSecret, share.id, share.pinHash, cookie(accessCookie(share.id)), now.getTime())) {
      return { state: 'pin', share, lockedUntil: share.pinLockedUntil && share.pinLockedUntil > now ? share.pinLockedUntil : null }
    }
    return { state: 'ok', share }
  }

  /** The page of a link: its state and, when it may be seen, its snapshot as JSON text. */
  async function open(token: string, cookie: CookieReader, userAgent: string | null): Promise<Opened & { snapshot?: string }> {
    const found = await find(token, cookie)
    if (found.state !== 'ok') return found
    const stored = await rt.files.get(revisionPrefix(found.share.id, found.share.revision) + SNAPSHOT_FILE)
    if (!stored) return { state: 'not_found' }
    if (!userAgent || !PREVIEW_BOTS.test(userAgent)) await rt.store.recordView(found.share.id, rt.now())
    return { ...found, snapshot: await new Response(stored.body as BodyInit).text() }
  }

  /** Checks the PIN; answers with the cookie that lets this browser in. */
  async function unlock(token: string, pin: string): Promise<{ name: string; value: string; maxAgeSeconds: number } | null> {
    const found = await find(token, () => undefined)
    if (found.state === 'ok') return null
    if (found.state !== 'pin') throw notFound()
    const { share } = found
    const now = rt.now()
    if (found.lockedUntil) {
      throw new ApiError(423, 'locked', 'Too many wrong PINs. Try again later.', { retryAfterSeconds: Math.ceil((found.lockedUntil.getTime() - now.getTime()) / 1000) })
    }
    if (!pinMatches(pin, share.pinHash!)) {
      const failures = share.pinFailures + 1
      const locked = failures >= PIN_ATTEMPTS
      await rt.store.updateShare(share.id, { pinFailures: locked ? 0 : failures, pinLockedUntil: locked ? new Date(now.getTime() + PIN_LOCK_MS) : null })
      if (locked) throw new ApiError(423, 'locked', 'Too many wrong PINs. Try again later.', { retryAfterSeconds: PIN_LOCK_MS / 1000 })
      throw new ApiError(401, 'wrong_pin', 'That is not the PIN of this link.', { attemptsLeft: PIN_ATTEMPTS - failures })
    }
    if (share.pinFailures > 0) await rt.store.updateShare(share.id, { pinFailures: 0, pinLockedUntil: null })
    return { name: accessCookie(share.id), value: signAccess(rt.cookieSecret, share.id, share.pinHash!, now.getTime() + ACCESS_MS), maxAgeSeconds: ACCESS_MS / 1000 }
  }

  /** One of the files of a link, for a browser that may see it. */
  async function file(token: string, name: string, cookie: CookieReader) {
    const found = await find(token, cookie)
    if (found.state === 'pin') throw new ApiError(401, 'pin_required', 'This link asks for a PIN.')
    if (found.state !== 'ok' || !found.share.files[name]) throw notFound()
    const stored = await rt.files.get(revisionPrefix(found.share.id, found.share.revision) + name)
    if (!stored) throw notFound()
    return stored
  }

  return { authenticate, create, replace, putFile, publish, list, revoke, find, open, unlock, file }
}

export type ShareService = ReturnType<typeof shareService>
