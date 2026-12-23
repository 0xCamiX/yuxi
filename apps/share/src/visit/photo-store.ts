// Thermal pictures of the visits. The files are too large for the storage of
// the answers, so they live in the browser's database, on this phone only.

import type { VisitThermal } from './visit'

/** The three files Yuxi keeps of a photo: the untouched original, a copy to look at and its thumbnail. */
export interface PhotoFiles { id: string; visitId: string; original: ArrayBuffer; file: ArrayBuffer; thumbnail: ArrayBuffer }

const MAX_SIDE = 1600
const THUMBNAIL_SIDE = 480

function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open('yuxi-visits', 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore('photos', { keyPath: 'id' }).createIndex('visitId', 'visitId')
    opening.onerror = () => reject(opening.error)
    opening.onsuccess = () => {
      const db = opening.result
      const transaction = db.transaction('photos', mode)
      const request = action(transaction.objectStore('photos'))
      transaction.oncomplete = () => { db.close(); resolve(request.result) }
      transaction.onabort = transaction.onerror = () => { db.close(); reject(transaction.error) }
    }
  })
}

export const photosOf = (visitId: string): Promise<PhotoFiles[]> => run('readonly', (s) => s.index('visitId').getAll(visitId))
export const deletePhoto = (id: string) => run('readwrite', (s) => s.delete(id))
export const deletePhotosOf = async (visitId: string) => { for (const p of await photosOf(visitId)) await deletePhoto(p.id) }

async function jpeg(image: ImageBitmap, side: number, quality: number): Promise<{ bytes: ArrayBuffer; width: number; height: number }> {
  const scale = Math.min(1, side / Math.max(image.width, image.height))
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) })
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('jpeg'))), 'image/jpeg', quality))
  return { bytes: await blob.arrayBuffer(), width: canvas.width, height: canvas.height }
}

/** Keeps a picture and returns the point it opens. The original is not touched: thermal cameras write their readings inside it. */
export async function addPhoto(visitId: string, picture: File): Promise<{ point: VisitThermal; files: PhotoFiles }> {
  const image = await createImageBitmap(picture, { imageOrientation: 'from-image' })
  const [copy, thumbnail] = [await jpeg(image, MAX_SIDE, 0.88), await jpeg(image, THUMBNAIL_SIDE, 0.78)]
  image.close()
  const original = await picture.arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', original))
  const id = crypto.randomUUID().replaceAll('-', '')
  const files: PhotoFiles = { id, visitId, original, file: copy.bytes, thumbnail: thumbnail.bytes }
  await run('readwrite', (s) => s.put(files))
  // Asks the browser not to clear the photos when the phone runs short of room.
  void navigator.storage?.persist?.()
  const ext = /\.([a-z0-9]{1,5})$/i.exec(picture.name)?.[1]?.toLowerCase() ?? 'jpg'
  return { files, point: { key: id, name: picture.name, ext, hash: Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join(''), width: copy.width, height: copy.height, place: '', tempC: null } }
}
