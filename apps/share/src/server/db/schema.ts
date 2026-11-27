// Records of the service in Postgres (Neon). Files live in Vercel Blob.

import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import type { FileIndex, Pending } from '../stores.ts'

const instant = (name: string) => timestamp(name, { withTimezone: true })

/** Who may publish links. The key is shown once, when the organization is created. */
export const organizations = pgTable('organizations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  keyHash: text('key_hash').notNull().unique(),
  /** First characters of the key, to tell keys apart without knowing them. */
  keyPrefix: text('key_prefix').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
  disabledAt: instant('disabled_at'),
})

export const shares = pgTable(
  'shares',
  {
    id: uuid('id').primaryKey(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id),
    projectId: text('project_id').notNull(),
    projectName: text('project_name').notNull(),
    clientName: text('client_name').notNull().default(''),
    createdBy: text('created_by').notNull().default(''),
    tokenHash: text('token_hash').notNull(),
    pinHash: text('pin_hash'),
    status: text('status').$type<'draft' | 'active' | 'revoked'>().notNull(),
    revision: integer('revision').notNull().default(0),
    files: jsonb('files').$type<FileIndex>().notNull().default({}),
    pending: jsonb('pending').$type<Pending | null>(),
    locale: text('locale').$type<'en' | 'es'>().notNull(),
    expiresAt: instant('expires_at').notNull(),
    createdAt: instant('created_at').notNull(),
    updatedAt: instant('updated_at').notNull(),
    appVersion: text('app_version').notNull().default(''),
    engineVersion: text('engine_version').notNull().default(''),
    schemaVersion: integer('schema_version').notNull().default(1),
    views: integer('views').notNull().default(0),
    lastViewedAt: instant('last_viewed_at'),
    pinFailures: integer('pin_failures').notNull().default(0),
    pinLockedUntil: instant('pin_locked_until'),
  },
  (t) => [uniqueIndex('shares_token_hash').on(t.tokenHash), index('shares_by_project').on(t.orgId, t.projectId, t.createdAt)],
)
