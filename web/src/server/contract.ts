// What the desktop app sends and what this service answers. The snapshot's
// full shape lives in the core (crates/yuxi-core, domain/share.rs) and in
// src/lib/types.ts; here only its envelope is checked, so a newer app can add
// fields without this service refusing them.

import { z } from 'zod'

/** Newest snapshot shape the page knows how to draw. */
export const SCHEMA_VERSION = 1
/** Vercel Functions take 4.5 MB per request: files travel one by one, under this. */
export const MAX_FILE_BYTES = 4_000_000
export const MAX_SNAPSHOT_BYTES = 3_000_000
export const SNAPSHOT_FILE = 'snapshot.json'
/** Files that may travel next to the snapshot, with the type each is served as. */
export const FILE_TYPES: Record<string, string> = {
  'field-current.json': 'application/json',
  'field-proposed.json': 'application/json',
  'report.pdf': 'application/pdf',
  'preview.jpg': 'image/jpeg',
}

export const locale = z.enum(['en', 'es'])
export type Locale = z.infer<typeof locale>

const snapshot = z.looseObject({
  schemaVersion: z.number().int().min(1).max(SCHEMA_VERSION),
  project: z.looseObject({ name: z.string() }),
  model: z.looseObject({}),
  current: z.array(z.unknown()),
})

export const publishBody = z.object({
  projectId: z.string().min(1).max(100),
  projectName: z.string().min(1).max(200),
  clientName: z.string().max(200).default(''),
  createdBy: z.string().max(100).default(''),
  expiresInDays: z.number().int().min(1).max(365),
  pin: z
    .string()
    .regex(/^\d{4,8}$/)
    .nullable()
    .default(null),
  locale,
  appVersion: z.string().max(40),
  engineVersion: z.string().max(40),
  snapshot,
})
export type PublishBody = z.infer<typeof publishBody>

export const revisionBody = z.object({ revision: z.number().int().min(1) })
export const unlockBody = z.object({ pin: z.string().regex(/^\d{4,8}$/) })

/** What the desktop app gets back about a link. */
export interface PublishedShare {
  id: string
  /** Only when the link is created: afterwards the service keeps a hash of it. */
  url?: string
  expiresAt: string
  revision: number
}
export interface ListedShare {
  id: string
  status: 'active' | 'expired' | 'revoked'
  expiresAt: string
  revision: number
  views: number
  lastViewedAt: string | null
}
