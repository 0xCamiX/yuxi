// Storage in memory, for tests and local development.

import type { FileStore, Organization, ShareRecord, ShareStore, StoredFile } from './stores.ts'

export class MemoryStore implements ShareStore {
  /** Organizations by the hash of their key. */
  organizations = new Map<string, Organization>()
  shares = new Map<string, ShareRecord>()

  async organizationByKeyHash(keyHash: string) {
    return this.organizations.get(keyHash) ?? null
  }
  async insertShare(share: ShareRecord) {
    this.shares.set(share.id, structuredClone(share))
  }
  async shareById(id: string) {
    const share = this.shares.get(id)
    return share ? structuredClone(share) : null
  }
  async shareByTokenHash(tokenHash: string) {
    const share = [...this.shares.values()].find((s) => s.tokenHash === tokenHash)
    return share ? structuredClone(share) : null
  }
  async sharesOfProject(orgId: string, projectId: string) {
    return [...this.shares.values()]
      .filter((s) => s.orgId === orgId && s.projectId === projectId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((s) => structuredClone(s))
  }
  async updateShare(id: string, patch: Partial<ShareRecord>) {
    const share = this.shares.get(id)
    if (share) Object.assign(share, structuredClone(patch))
  }
  async recordView(id: string, at: Date) {
    const share = this.shares.get(id)
    if (!share) return
    share.views += 1
    share.lastViewedAt = at
  }
}

export class MemoryFiles implements FileStore {
  files = new Map<string, { body: Uint8Array; contentType: string }>()

  async put(path: string, body: Uint8Array, contentType: string) {
    this.files.set(path, { body, contentType })
  }
  async get(path: string): Promise<StoredFile | null> {
    return this.files.get(path) ?? null
  }
  async deletePrefix(prefix: string) {
    for (const path of [...this.files.keys()]) if (path.startsWith(prefix)) this.files.delete(path)
  }
}
