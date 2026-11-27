// Files of the links in a private Vercel Blob store: nothing in it has a
// public address, so a file is only ever served after its link was checked.

import { del, get, list, put } from '@vercel/blob'
import type { FileStore, StoredFile } from './stores.ts'

export class BlobFiles implements FileStore {
  async put(path: string, body: Uint8Array, contentType: string) {
    await put(path, Buffer.from(body), { access: 'private', contentType, addRandomSuffix: false, allowOverwrite: true })
  }
  async get(path: string): Promise<StoredFile | null> {
    const result = await get(path, { access: 'private' })
    if (!result || result.statusCode !== 200) return null
    return { body: result.stream, contentType: result.blob.contentType }
  }
  async deletePrefix(prefix: string) {
    let cursor: string | undefined
    do {
      const page = await list({ prefix, cursor })
      if (page.blobs.length > 0) await del(page.blobs.map((b) => b.url))
      cursor = page.hasMore ? page.cursor : undefined
    } while (cursor)
  }
}
