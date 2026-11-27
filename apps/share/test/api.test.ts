// The service end to end through its HTTP face, with storage in memory and a
// clock the test moves.

import { beforeEach, describe, expect, it } from 'vitest'
import { createApi } from '../src/server/api.ts'
import { MAX_FILE_BYTES, MAX_SNAPSHOT_BYTES } from '../src/server/contract.ts'
import { sha256 } from '../src/server/security.ts'
import { PIN_ATTEMPTS, PIN_LOCK_MS } from '../src/server/shares.ts'
import { MemoryFiles, MemoryStore } from '../src/server/store-memory.ts'

const KEY = 'yx_test-key-0123456789'
const OTHER_KEY = 'yx_other-key-0123456789'
const DAY = 86_400_000

let store: MemoryStore
let files: MemoryFiles
let clock: Date
let api: ReturnType<typeof createApi>

const snapshot = (name = 'Bodega') => ({ schemaVersion: 1, project: { name, client: 'Textiles del Valle' }, model: { envelope: {} }, current: [{ ach: 1.8 }], files: [] })
const body = (over: Record<string, unknown> = {}) => ({
  projectId: 'p1', projectName: 'Bodega', clientName: 'Textiles del Valle', createdBy: 'Ana', expiresInDays: 30, pin: null, locale: 'es', appVersion: '0.3.0', engineVersion: '1.1.0', snapshot: snapshot(), ...over,
})

function call(method: string, path: string, options: { key?: string | null; json?: unknown; bytes?: Uint8Array; type?: string; cookie?: string; agent?: string } = {}) {
  const headers: Record<string, string> = {}
  const key = options.key === undefined ? KEY : options.key
  if (key) headers.Authorization = `Bearer ${key}`
  if (options.json !== undefined) headers['Content-Type'] = 'application/json'
  if (options.type) headers['Content-Type'] = options.type
  if (options.cookie) headers.Cookie = options.cookie
  if (options.agent) headers['User-Agent'] = options.agent
  return api.app.request(`https://share.test/api/v1${path}`, { method, headers, body: (options.bytes as BodyInit | undefined) ?? (options.json !== undefined ? JSON.stringify(options.json) : undefined) })
}

/** Creates a link and publishes it, as the desktop app does. */
async function publish(over: Record<string, unknown> = {}, withFiles: Record<string, Uint8Array> = {}) {
  const created = await (await call('POST', '/shares', { json: body(over) })).json()
  for (const [name, bytes] of Object.entries(withFiles)) await call('PUT', `/shares/${created.id}/files/${name}?revision=${created.revision}`, { bytes, type: 'application/octet-stream' })
  await call('POST', `/shares/${created.id}/publish`, { json: { revision: created.revision } })
  return { id: created.id as string, url: created.url as string, token: (created.url as string).split('/s/')[1] }
}
const open = (token: string, cookie?: string, agent: string | null = 'Mozilla/5.0') => api.shares.open(token, (name) => cookie?.split('; ').find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1), agent)

beforeEach(() => {
  store = new MemoryStore()
  files = new MemoryFiles()
  clock = new Date('2026-11-26T15:00:00Z')
  store.organizations.set(sha256(KEY), { id: '11111111-1111-4111-8111-111111111111', name: 'Vientos SAS', disabledAt: null })
  store.organizations.set(sha256(OTHER_KEY), { id: '22222222-2222-4222-8222-222222222222', name: 'Otra', disabledAt: null })
  api = createApi({ store, files, cookieSecret: 'test-secret', publicUrl: null, now: () => clock })
})

describe('the key of the organization', () => {
  it('is required and checked', async () => {
    expect((await call('GET', '/ping', { key: null })).status).toBe(401)
    expect((await call('GET', '/ping', { key: 'yx_unknown' })).status).toBe(401)
    const pong = await call('GET', '/ping')
    expect(await pong.json()).toEqual({ organization: 'Vientos SAS' })
    expect(pong.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    store.organizations.get(sha256(KEY))!.disabledAt = new Date()
    expect((await call('GET', '/ping')).status).toBe(401)
  })
})

describe('publishing a link', () => {
  it('goes live only once it is published, and never stores its address', async () => {
    const response = await call('POST', '/shares', { json: body() })
    expect(response.status).toBe(201)
    const created = await response.json()
    expect(created.url).toMatch(/^https:\/\/share\.test\/s\/[A-Za-z0-9_-]{22}$/)
    expect(created).toMatchObject({ revision: 1, expiresAt: new Date(clock.getTime() + 30 * DAY).toISOString() })
    const token = created.url.split('/s/')[1]
    // Not a link yet: an upload cut short must never show.
    expect((await open(token)).state).toBe('not_found')

    const field = new TextEncoder().encode('{"nx":2}')
    expect((await call('PUT', `/shares/${created.id}/files/field-current.json?revision=1`, { bytes: field, type: 'application/json' })).status).toBe(204)
    expect((await call('PUT', `/shares/${created.id}/files/notes.txt?revision=1`, { bytes: field })).status).toBe(400)
    expect((await call('PUT', `/shares/${created.id}/files/field-current.json?revision=7`, { bytes: field })).status).toBe(409)
    expect((await call('PUT', `/shares/${created.id}/files/field-current.json`, { bytes: field })).status).toBe(400)
    expect((await call('PUT', `/shares/${created.id}/files/report.pdf?revision=1`, { bytes: new Uint8Array(MAX_FILE_BYTES + 1) })).status).toBe(413)
    expect((await call('POST', `/shares/${created.id}/publish`, { json: { revision: 3 } })).status).toBe(409)
    const live = await (await call('POST', `/shares/${created.id}/publish`, { json: { revision: 1 } })).json()
    expect(live).toMatchObject({ id: created.id, revision: 1 })

    const opened = await open(token)
    expect(opened.state).toBe('ok')
    expect(JSON.parse(opened.snapshot!).project.client).toBe('Textiles del Valle')
    // Only the hash of the token is kept.
    const kept = JSON.stringify([...store.shares.values()])
    expect(kept).not.toContain(token)
    expect(kept).toContain(sha256(token))

    const served = await call('GET', `/view/${token}/files/field-current.json`, { key: null })
    expect([served.status, served.headers.get('content-type'), await served.text()]).toEqual([200, 'application/json', '{"nx":2}'])
    expect(served.headers.get('cache-control')).toBe('private, max-age=600')
    expect((await call('GET', `/view/${token}/files/report.pdf`, { key: null })).status).toBe(404)
    expect((await call('GET', '/view/not-a-token/files/field-current.json', { key: null })).status).toBe(404)
  })

  it('refuses bodies it cannot take', async () => {
    expect((await call('POST', '/shares', { json: body({ snapshot: { ...snapshot(), schemaVersion: 99 } }) })).status).toBe(400)
    expect((await call('POST', '/shares', { json: body({ pin: '12' }) })).status).toBe(400)
    expect((await call('POST', '/shares', { json: body({ expiresInDays: 0 }) })).status).toBe(400)
    expect((await call('POST', '/shares', { bytes: new TextEncoder().encode('not json'), type: 'application/json' })).status).toBe(400)
    const huge = await call('POST', '/shares', { json: body({ snapshot: { ...snapshot(), padding: 'x'.repeat(MAX_SNAPSHOT_BYTES) } }) })
    expect([huge.status, (await huge.json()).error.code]).toEqual([413, 'snapshot_too_large'])
    expect(store.shares.size).toBe(0)
    // A newer app may add fields: they are kept, not refused.
    const { token } = await publish({ snapshot: { ...snapshot(), somethingNew: { a: 1 } } })
    expect(JSON.parse((await open(token)).snapshot!).somethingNew).toEqual({ a: 1 })
  })

  it('counts the times the client opens it, not the previews', async () => {
    const { token, id } = await publish()
    await open(token)
    await open(token, undefined, 'WhatsApp/2.23.20.0 A')
    await open(token, undefined, 'facebookexternalhit/1.1')
    clock = new Date(clock.getTime() + 3_600_000)
    await open(token)
    const [listed] = (await (await call('GET', '/shares?projectId=p1')).json()).shares
    expect(listed).toEqual({ id, status: 'active', expiresAt: new Date('2026-12-26T15:00:00Z').toISOString(), revision: 1, views: 2, lastViewedAt: clock.toISOString() })
  })
})

describe('replacing what a link shows', () => {
  it('keeps the address and switches in one step', async () => {
    const { id, token } = await publish({}, { 'field-current.json': new TextEncoder().encode('old') })
    const replaced = await (await call('PUT', `/shares/${id}`, { json: body({ projectName: 'Bodega norte', snapshot: snapshot('Bodega norte') }) })).json()
    expect(replaced).toEqual({ id, expiresAt: new Date(clock.getTime() + 30 * DAY).toISOString(), revision: 2 })
    expect(replaced.url).toBeUndefined()
    // Until it is published the client still sees the first revision, whole.
    expect(JSON.parse((await open(token)).snapshot!).project.name).toBe('Bodega')
    await call('PUT', `/shares/${id}/files/field-current.json?revision=2`, { bytes: new TextEncoder().encode('new') })
    await call('POST', `/shares/${id}/publish`, { json: { revision: 2 } })
    expect(JSON.parse((await open(token)).snapshot!).project.name).toBe('Bodega norte')
    expect(await (await call('GET', `/view/${token}/files/field-current.json`, { key: null })).text()).toBe('new')
    // The files of the old revision are gone.
    expect([...files.files.keys()].filter((p) => p.includes('/r1/'))).toEqual([])
    expect(store.shares.get(id)).toMatchObject({ revision: 2, projectName: 'Bodega norte', pending: null })
  })

  it('throws away an upload that was never finished', async () => {
    const { id } = await publish()
    await call('PUT', `/shares/${id}`, { json: body() })
    await call('PUT', `/shares/${id}/files/report.pdf?revision=2`, { bytes: new Uint8Array([1, 2, 3]) })
    const again = await (await call('PUT', `/shares/${id}`, { json: body() })).json()
    expect(again.revision).toBe(3)
    expect([...files.files.keys()].filter((p) => p.includes('/r2/'))).toEqual([])
  })
})

describe('a link with a PIN', () => {
  it('opens with the PIN, remembers the browser and locks after too many wrong ones', async () => {
    const { token, id } = await publish({ pin: '4821' }, { 'report.pdf': new Uint8Array([37, 80, 68, 70]) })
    expect((await open(token)).state).toBe('pin')
    expect((await open(token)).snapshot).toBeUndefined()
    expect((await call('GET', `/view/${token}/files/report.pdf`, { key: null })).status).toBe(401)
    expect(JSON.stringify([...store.shares.values()])).not.toContain('4821')

    const wrong = await call('POST', `/view/${token}/unlock`, { key: null, json: { pin: '0000' } })
    expect([wrong.status, await wrong.json()]).toEqual([401, { error: { code: 'wrong_pin', message: 'That is not the PIN of this link.', attemptsLeft: PIN_ATTEMPTS - 1 } }])
    for (let i = 0; i < PIN_ATTEMPTS - 2; i++) await call('POST', `/view/${token}/unlock`, { key: null, json: { pin: '0000' } })
    const locked = await call('POST', `/view/${token}/unlock`, { key: null, json: { pin: '0000' } })
    expect([locked.status, (await locked.json()).error.code]).toEqual([423, 'locked'])
    // Locked: not even the right PIN opens it.
    expect((await call('POST', `/view/${token}/unlock`, { key: null, json: { pin: '4821' } })).status).toBe(423)
    expect((await open(token)).state).toBe('pin')

    clock = new Date(clock.getTime() + PIN_LOCK_MS + 1000)
    const unlocked = await call('POST', `/view/${token}/unlock`, { key: null, json: { pin: '4821' } })
    expect(unlocked.status).toBe(200)
    const setCookie = unlocked.headers.get('set-cookie')!
    expect(setCookie).toMatch(/HttpOnly/)
    expect(setCookie).toMatch(/Secure/)
    expect(setCookie).toMatch(/SameSite=Lax/)
    const cookie = setCookie.split(';')[0]
    expect((await open(token, cookie)).state).toBe('ok')
    expect((await call('GET', `/view/${token}/files/report.pdf`, { key: null, cookie })).status).toBe(200)
    expect((await open(token, cookie.replace(/.$/, 'x'))).state).toBe('pin')

    // The cookie ends with time, and with the PIN it was issued for.
    const later = clock
    clock = new Date(clock.getTime() + 13 * 3_600_000)
    expect((await open(token, cookie)).state).toBe('pin')
    clock = later
    await call('PUT', `/shares/${id}`, { json: body({ pin: '7777' }) })
    await call('POST', `/shares/${id}/publish`, { json: { revision: 2 } })
    expect((await open(token, cookie)).state).toBe('pin')
    expect((await call('POST', `/view/${token}/unlock`, { key: null, json: { pin: 'abcd' } })).status).toBe(400)
  })
})

describe('the end of a link', () => {
  it('expires on its date', async () => {
    const { token } = await publish({ expiresInDays: 2 })
    clock = new Date(clock.getTime() + 2 * DAY - 1000)
    expect((await open(token)).state).toBe('ok')
    clock = new Date(clock.getTime() + 2000)
    expect((await open(token)).state).toBe('expired')
    expect((await call('GET', `/view/${token}/files/field-current.json`, { key: null })).status).toBe(404)
    expect((await (await call('GET', '/shares?projectId=p1')).json()).shares[0].status).toBe('expired')
  })

  it('is revoked for good, files included', async () => {
    const { id, token } = await publish({}, { 'report.pdf': new Uint8Array([1]) })
    expect(files.files.size).toBe(2)
    expect((await call('DELETE', `/shares/${id}`)).status).toBe(204)
    expect((await open(token)).state).toBe('revoked')
    expect(files.files.size).toBe(0)
    expect((await (await call('GET', '/shares?projectId=p1')).json()).shares[0].status).toBe('revoked')
    expect((await call('PUT', `/shares/${id}`, { json: body() })).status).toBe(404)
    expect((await call('DELETE', `/shares/${id}`)).status).toBe(404)
    expect((await call('DELETE', '/shares/not-an-id')).status).toBe(404)
  })

  it('belongs to its organization only', async () => {
    const { id } = await publish()
    for (const [method, path, json] of [['PUT', `/shares/${id}`, body()], ['DELETE', `/shares/${id}`, undefined], ['POST', `/shares/${id}/publish`, { revision: 1 }]] as const) {
      expect((await call(method, path, { key: OTHER_KEY, json })).status).toBe(404)
    }
    expect((await (await call('GET', '/shares?projectId=p1', { key: OTHER_KEY })).json()).shares).toEqual([])
    expect((await call('GET', '/shares')).status).toBe(400)
    // Newest first, and a link whose first upload never finished is not listed.
    clock = new Date(clock.getTime() + 60_000)
    const second = await publish()
    await call('POST', '/shares', { json: body() })
    const listed = (await (await call('GET', '/shares?projectId=p1')).json()).shares.map((s: { id: string }) => s.id)
    expect(listed).toEqual([second.id, id])
  })
})
