// Records in Postgres through Drizzle. It takes any Postgres database Drizzle
// can drive: Neon over HTTP in production, PGlite in the tests.

import { and, desc, eq, sql } from 'drizzle-orm'
import type { PgDatabase } from 'drizzle-orm/pg-core'
import * as schema from './db/schema.ts'
import type { Organization, ShareRecord, ShareStore } from './stores.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Database = PgDatabase<any, typeof schema>

export class PostgresStore implements ShareStore {
  constructor(private db: Database) {}

  async organizationByKeyHash(keyHash: string): Promise<Organization | null> {
    const [row] = await this.db.select().from(schema.organizations).where(eq(schema.organizations.keyHash, keyHash)).limit(1)
    return row ? { id: row.id, name: row.name, disabledAt: row.disabledAt } : null
  }
  async insertShare(share: ShareRecord) {
    await this.db.insert(schema.shares).values(share)
  }
  async shareById(id: string): Promise<ShareRecord | null> {
    const [row] = await this.db.select().from(schema.shares).where(eq(schema.shares.id, id)).limit(1)
    return row ?? null
  }
  async shareByTokenHash(tokenHash: string): Promise<ShareRecord | null> {
    const [row] = await this.db.select().from(schema.shares).where(eq(schema.shares.tokenHash, tokenHash)).limit(1)
    return row ?? null
  }
  async sharesOfProject(orgId: string, projectId: string): Promise<ShareRecord[]> {
    return this.db
      .select()
      .from(schema.shares)
      .where(and(eq(schema.shares.orgId, orgId), eq(schema.shares.projectId, projectId)))
      .orderBy(desc(schema.shares.createdAt))
  }
  async updateShare(id: string, patch: Partial<ShareRecord>) {
    const { id: _id, ...fields } = patch
    if (Object.keys(fields).length > 0) await this.db.update(schema.shares).set(fields).where(eq(schema.shares.id, id))
  }
  async recordView(id: string, at: Date) {
    await this.db
      .update(schema.shares)
      .set({ views: sql`${schema.shares.views} + 1`, lastViewedAt: at })
      .where(eq(schema.shares.id, id))
  }
}
