// Everything under /api goes to the Hono app.

import type { APIRoute } from 'astro'
import { service } from '../../server/runtime.ts'

export const prerender = false

export const ALL: APIRoute = ({ request }) => service().app.fetch(request)
