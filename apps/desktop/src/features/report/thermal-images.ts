// Pictures of the thermal camera for the PDF. Each is drawn smaller than it is
// stored, so a report with many of them can still be mailed or attached to a
// client link.

import type { ReportData } from '@yuxi/ui/lib/types'
import { call } from '@/lib/api'

/** Pixels of the long side: sharp at the size they are printed. */
const LONG_SIDE = 640

async function shrink(url: string): Promise<string> {
  const image = new Image()
  image.src = url
  await image.decode()
  const scale = Math.min(1, LONG_SIDE / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.naturalWidth * scale)
  canvas.height = Math.round(image.naturalHeight * scale)
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.82)
}

/** JPEG data URL of each picture by photo id. One that cannot be read is left out instead of failing the report. */
export async function thermalImages(photos: ReportData['thermalPhotos']): Promise<Record<string, string>> {
  const images: Record<string, string> = {}
  // One at a time: the stored copies are large.
  for (const { id } of photos) {
    try {
      images[id] = await shrink((await call('photo_image', { id, full: true })).url)
    } catch {
      // Its frame says the picture is missing.
    }
  }
  return images
}
