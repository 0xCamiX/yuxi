// The Postgres store against a real Postgres (PGlite, in process), with the
// migration the deployment will run.

import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import * as schema from '../src/server/db/schema.ts'
import { sha256 } from '../src/server/security.ts'
import { PostgresStore } from '../src/server/store-postgres.ts'
import type { ShareRecord } from '../src/server/stores.ts'

const ORG = '11111111-1111-4111-8111-111111111111'
let store: PostgresStore

const share = (id: string, over: Partial<ShareRecord> = {}): ShareRecord => ({
  id, orgId: ORG, projectId: 'p1', projectName: 'Bodega', clientName: 'Textiles', createdBy: 'Ana', tokenHash: sha256(id), pinHash: null, status: 'active', revision: 1,
  files: { 'report.pdf': { size: 10, contentType: 'application/pdf' } }, pending: null, locale: 'es',
  expiresAt: new Date('2026-12-26T15:00:00Z'), createdAt: new Date('2026-11-26T15:00:00Z'), updatedAt: new Date('2026-11-26T15:00:00Z'),
  appVersion: '0.3.0', engineVersion: '1.1.0', schemaVersion: 1, views: 0, lastViewedAt: null, pinFailures: 0, pinLockedUntil: null, ...over,
})

beforeAll(async () => {
  const client = new PGlite()
  const folder = join(import.meta.dirname, '..', 'drizzle')
  for (const file of readdirSync(folder).filter((f) => f.endsWith('.sql')).sort()) {
    for (const statement of readFileSync(join(folder, file), 'utf8').split('--> statement-breakpoint')) await client.exec(statement)
  }
  const db = drizzle(client, { schema })
  await db.insert(schema.organizations).values({ id: ORG, name: 'Vientos SAS', keyHash: sha256('key'), keyPrefix: 'yx_abc' })
  store = new PostgresStore(db)
})

describe('the Postgres store', () => {
  it('finds an organization by the hash of its key', async () => {
    expect(await store.organizationByKeyHash(sha256('key'))).toEqual({ id: ORG, name: 'Vientos SAS', disabledAt: null })
    expect(await store.organizationByKeyHash(sha256('other'))).toBeNull()
  })

  it('keeps a link as it was given, dates and JSON included', async () => {
    const a = share('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', { pinHash: 'salt:hash', pending: { revision: 2, files: {}, projectName: 'Bodega', clientName: 'Textiles', locale: 'en', expiresAt: '2027-01-01T00:00:00.000Z', pinHash: null, appVersion: '0.3.0', engineVersion: '1.1.0', schemaVersion: 1 } })
    await store.insertShare(a)
    expect(await store.shareById(a.id)).toEqual(a)
    expect(await store.shareByTokenHash(a.tokenHash)).toEqual(a)
    expect(await store.shareById('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')).toBeNull()
    // The token is unique: two links can never answer to the same address.
    await expect(store.insertShare(share('cccccccc-cccc-4ccc-8ccc-cccccccccccc', { tokenHash: a.tokenHash }))).rejects.toThrow()
  })

  it('updates, counts views and lists a project newest first', async () => {
    const id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    await store.insertShare(share(id, { createdAt: new Date('2026-11-27T15:00:00Z') }))
    await store.updateShare(id, { status: 'revoked', files: {}, pending: null, pinLockedUntil: new Date('2026-11-27T16:00:00Z') })
    await store.updateShare(id, {})
    const at = new Date('2026-11-28T09:00:00Z')
    await store.recordView(id, at)
    await store.recordView(id, at)
    expect(await store.shareById(id)).toMatchObject({ status: 'revoked', files: {}, views: 2, lastViewedAt: at, pinLockedUntil: new Date('2026-11-27T16:00:00Z') })
    await store.insertShare(share('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', { projectId: 'p2' }))
    expect((await store.sharesOfProject(ORG, 'p1')).map((s) => s.id)).toEqual([id, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'])
    expect(await store.sharesOfProject('22222222-2222-4222-8222-222222222222', 'p1')).toEqual([])
  })
})
