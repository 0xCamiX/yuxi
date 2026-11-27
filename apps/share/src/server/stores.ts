// What the service needs from its storage: a place for the records
// (organizations and links) and a place for the files of each link. In
// production they are Neon Postgres and private Vercel Blob; in tests and
// local development, memory.

import type { Locale } from './contract.ts'

export interface Organization {
  id: string
  name: string
  disabledAt: Date | null
}

/** Files of one revision, by name. */
export type FileIndex = Record<string, { size: number; contentType: string }>

/** A revision being uploaded: it replaces the live one when it is published. */
export interface Pending {
  revision: number
  files: FileIndex
  projectName: string
  clientName: string
  locale: Locale
  expiresAt: string
  /** The PIN the link will ask for once this revision is live; null for none. */
  pinHash: string | null
  appVersion: string
  engineVersion: string
  schemaVersion: number
}

export interface ShareRecord {
  id: string
  orgId: string
  projectId: string
  projectName: string
  clientName: string
  createdBy: string
  /** SHA-256 of the token: the address of a link is never stored. */
  tokenHash: string
  pinHash: string | null
  /** `draft` until its first revision is published. */
  status: 'draft' | 'active' | 'revoked'
  /** Live revision; 0 while there is none. */
  revision: number
  files: FileIndex
  pending: Pending | null
  locale: Locale
  expiresAt: Date
  createdAt: Date
  updatedAt: Date
  appVersion: string
  engineVersion: string
  schemaVersion: number
  views: number
  lastViewedAt: Date | null
  pinFailures: number
  pinLockedUntil: Date | null
}

export interface ShareStore {
  organizationByKeyHash(keyHash: string): Promise<Organization | null>
  insertShare(share: ShareRecord): Promise<void>
  shareById(id: string): Promise<ShareRecord | null>
  shareByTokenHash(tokenHash: string): Promise<ShareRecord | null>
  /** Links of one project of one organization, newest first. */
  sharesOfProject(orgId: string, projectId: string): Promise<ShareRecord[]>
  updateShare(id: string, patch: Partial<ShareRecord>): Promise<void>
  /** Counts one more opening of the link. */
  recordView(id: string, at: Date): Promise<void>
}

export interface StoredFile {
  body: Uint8Array | ReadableStream<Uint8Array>
  contentType: string
}

export interface FileStore {
  put(path: string, body: Uint8Array, contentType: string): Promise<void>
  get(path: string): Promise<StoredFile | null>
  /** Deletes every file whose path starts with `prefix`. */
  deletePrefix(prefix: string): Promise<void>
}

/** Everything a request handler needs; tests build their own. */
export interface Runtime {
  store: ShareStore
  files: FileStore
  /** Signs the cookie that remembers a PIN was typed. */
  cookieSecret: string
  /** Address links are given under; `null` takes the one of the request. */
  publicUrl: string | null
  now: () => Date
}

/** Where the files of a revision of a link live. */
export const revisionPrefix = (shareId: string, revision: number): string => `shares/${shareId}/r${revision}/`
export const sharePrefix = (shareId: string): string => `shares/${shareId}/`
