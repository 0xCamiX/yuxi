// HTTP face of the service (Hono). Under `/api/v1`: what the desktop app
// calls with the organization's key, and `view/*`, what the page of a link
// calls from the client's browser.

import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { createMiddleware } from 'hono/factory'
import { MAX_SNAPSHOT_BYTES, publishBody, revisionBody, unlockBody } from './contract.ts'
import { ApiError, shareService } from './shares.ts'
import type { Organization, Runtime } from './stores.ts'

type Env = { Variables: { organization: Organization } }

export function createApi(rt: Runtime) {
  const shares = shareService(rt)
  const app = new Hono<Env>().basePath('/api/v1')

  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json({ error: { code: error.code, message: error.message, ...error.details } }, error.status)
    console.error(error)
    return c.json({ error: { code: 'internal', message: 'Unexpected error.' } }, 500)
  })
  app.notFound((c) => c.json({ error: { code: 'not_found', message: 'No such route.' } }, 404))
  // Nothing here is for search engines or shared caches.
  app.use(async (c, next) => {
    await next()
    c.header('X-Robots-Tag', 'noindex, nofollow')
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'private, no-store')
  })

  const withKey = createMiddleware<Env>(async (c, next) => {
    c.set('organization', await shares.authenticate(c.req.header('authorization')))
    await next()
  })
  const origin = (url: string) => rt.publicUrl ?? new URL(url).origin

  /** The body of a creation or a replacement: large, so its size is checked before it is parsed. */
  async function publishedBody(request: Request) {
    const text = await request.text()
    if (text.length > MAX_SNAPSHOT_BYTES) throw new ApiError(413, 'snapshot_too_large', `The snapshot may be up to ${MAX_SNAPSHOT_BYTES / 1e6} MB.`)
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      throw new ApiError(400, 'invalid_body', 'The body is not JSON.')
    }
    const parsed = publishBody.safeParse(json)
    if (!parsed.success) throw new ApiError(400, 'invalid_body', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    return parsed.data
  }

  app.get('/ping', withKey, (c) => c.json({ organization: c.var.organization.name }))

  app.post('/shares', withKey, async (c) => c.json(await shares.create(c.var.organization, await publishedBody(c.req.raw), origin(c.req.url)), 201))

  app.put('/shares/:id', withKey, async (c) => c.json(await shares.replace(c.var.organization, c.req.param('id'), await publishedBody(c.req.raw))))

  app.put('/shares/:id/files/:name', withKey, async (c) => {
    const revision = Number(c.req.query('revision'))
    if (!Number.isInteger(revision) || revision < 1) throw new ApiError(400, 'invalid_revision', 'The revision is missing.')
    await shares.putFile(c.var.organization, c.req.param('id'), c.req.param('name'), revision, new Uint8Array(await c.req.arrayBuffer()))
    return c.body(null, 204)
  })

  app.post('/shares/:id/publish', withKey, zValidator('json', revisionBody), async (c) => c.json(await shares.publish(c.var.organization, c.req.param('id'), c.req.valid('json').revision)))

  app.get('/shares', withKey, async (c) => {
    const projectId = c.req.query('projectId')
    if (!projectId) throw new ApiError(400, 'missing_project', 'projectId is required.')
    return c.json({ shares: await shares.list(c.var.organization, projectId) })
  })

  app.delete('/shares/:id', withKey, async (c) => {
    await shares.revoke(c.var.organization, c.req.param('id'))
    return c.body(null, 204)
  })

  app.post('/view/:token/unlock', zValidator('json', unlockBody), async (c) => {
    const access = await shares.unlock(c.req.param('token'), c.req.valid('json').pin)
    if (access) setCookie(c, access.name, access.value, { httpOnly: true, secure: new URL(c.req.url).protocol === 'https:', sameSite: 'Lax', path: '/', maxAge: access.maxAgeSeconds })
    return c.json({ ok: true })
  })

  app.get('/view/:token/files/:name', async (c) => {
    const name = c.req.param('name')
    const stored = await shares.file(c.req.param('token'), name, (cookie) => getCookie(c, cookie))
    return new Response(stored.body as BodyInit, {
      headers: {
        'Content-Type': stored.contentType,
        // The files of a revision never change, but only whoever holds the link may keep them.
        'Cache-Control': 'private, max-age=600',
        ...(name.endsWith('.pdf') ? { 'Content-Disposition': 'inline; filename="yuxi-report.pdf"' } : {}),
      },
    })
  })

  return { app, shares }
}
