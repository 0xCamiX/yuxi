// The service as it runs: Neon and private Blob in production, memory when
// `SHARE_STORE=memory` (local development and the end-to-end test).

import { neon } from '@neondatabase/serverless'
import { drizzle } from 'drizzle-orm/neon-http'
import { createApi } from './api.ts'
import * as schema from './db/schema.ts'
import { BlobFiles } from './files-blob.ts'
import { sha256 } from './security.ts'
import { MemoryFiles, MemoryStore } from './store-memory.ts'
import { PostgresStore } from './store-postgres.ts'
import type { Runtime } from './stores.ts'

const env = (name: string): string | undefined => process.env[name] ?? (import.meta.env as Record<string, string | undefined> | undefined)?.[name]

function required(name: string): string {
  const value = env(name)
  if (!value) throw new Error(`${name} is not set. See apps/share/README.md.`)
  return value
}

function build(): Runtime {
  const publicUrl = env('SHARE_PUBLIC_URL')?.replace(/\/+$/, '') || null
  const now = () => new Date()
  if (env('SHARE_STORE') === 'memory') {
    const store = new MemoryStore()
    // One organization, with the key the developer chooses.
    const key = env('SHARE_DEV_KEY')
    if (key) store.organizations.set(sha256(key), { id: '00000000-0000-4000-8000-000000000001', name: 'Development', disabledAt: null })
    return { store, files: new MemoryFiles(), cookieSecret: env('SHARE_COOKIE_SECRET') ?? 'development-only-secret', publicUrl, now }
  }
  return { store: new PostgresStore(drizzle(neon(required('DATABASE_URL')), { schema })), files: new BlobFiles(), cookieSecret: required('SHARE_COOKIE_SECRET'), publicUrl, now }
}

// Built on first use (not at import, so a build without the variables does not
// fail) and kept across the dev server's reloads, so links in memory survive an edit.
const holder = globalThis as typeof globalThis & { __yuxiShare?: ReturnType<typeof createApi> }

export function service(): ReturnType<typeof createApi> {
  return (holder.__yuxiShare ??= createApi(build()))
}
