// The file the form hands to Yuxi: the same `.yuxi` archive the desktop app
// exports and imports (a zip with the project, its photos and its models), so
// a visit enters through the Import button like any other project.

import { version as appVersion } from '../../../../package.json'
import { translate } from '@yuxi/ui/i18n'
import { fold, formatDate } from '@yuxi/ui/lib/format'
import type { Locale } from '@yuxi/ui/lib/types'
import type { PhotoFiles } from './photo-store'
import { toModel, toProject, type Visit } from './visit'

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** A zip stored without compression: texts are short and photos are already compressed. */
export function zip(entries: [name: string, content: string | ArrayBuffer][]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder()
  const files = entries.map(([name, content]) => ({ name: encoder.encode(name), data: typeof content === 'string' ? encoder.encode(content) : new Uint8Array(content) }))
  const total = files.reduce((n, f) => n + 30 + 46 + 2 * f.name.length + f.data.length, 22)
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  let at = 0
  const u16 = (v: number) => { view.setUint16(at, v, true); at += 2 }
  const u32 = (v: number) => { view.setUint32(at, v, true); at += 4 }
  const raw = (bytes: Uint8Array) => { out.set(bytes, at); at += bytes.length }
  /** The fields both headers share: UTF-8 names, stored, 1 January 1980, sizes. */
  const common = (f: (typeof files)[number], crc: number) => { u16(20); u16(0x0800); u16(0); u16(0); u16(0x21); u32(crc); u32(f.data.length); u32(f.data.length); u16(f.name.length); u16(0) }
  const placed = files.map((f) => {
    const offset = at
    const crc = crc32(f.data)
    u32(0x04034b50); common(f, crc); raw(f.name); raw(f.data)
    return { f, crc, offset }
  })
  const directory = at
  for (const { f, crc, offset } of placed) {
    u32(0x02014b50); u16(20); common(f, crc); u16(0); u16(0); u16(0); u32(0); u32(offset); raw(f.name)
  }
  const size = at - directory
  u32(0x06054b50); u16(0); u16(0); u16(files.length); u16(files.length); u32(size); u32(directory); u16(0)
  return out
}

/** Local date and time as the core writes them: 2026-12-23T15:04:05. */
export function localNow(d = new Date()): string {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 19)
}

export const fileName = (v: Visit) => `visita-${fold(v.name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'yuxi'}-${v.date}.yuxi`

/** The thermal points as the app stores its photos. They are left out of the AI analysis, which they would mislead. */
const photoRecords = (v: Visit, files: PhotoFiles[], projectId: string, now: string) =>
  v.thermal.filter((p) => files.some((f) => f.id === p.key)).map((p, i) => ({
    id: p.key, projectId, label: `F${String(i + 1).padStart(2, '0')}`, originalName: p.name,
    file: `${p.key}.jpg`, thumbnail: `${p.key}_t.jpg`, original: `${p.key}_orig.${p.ext}`,
    width: p.width, height: p.height, tokens: Math.ceil(p.width / 28) * Math.ceil(p.height / 28), hash: p.hash,
    shot: 'thermal', quality: { sharpness: 0, brightness: 0, acceptable: true, issue: 'none' }, included: false,
    gps: null, capturedAt: null, thermal: { place: p.place.trim(), tempC: p.tempC }, createdAt: now,
  }))

/** The archive of a visit; null while it lacks what the 3D model needs. */
export function toArchive(v: Visit, files: PhotoFiles[], locale: Locale, now = localNow()): Uint8Array<ArrayBuffer> | null {
  const model = toModel(v, locale)
  if (!model || !v.name.trim() || !v.use) return null
  const project = toProject(v, now)
  const meta = { version: 1, origin: 'imported', note: translate(locale, 'visit', 'versionNote', { date: formatDate(v.date, locale) }), author: project.createdBy, createdAt: now }
  const photos = photoRecords(v, files, project.id, now)
  return zip([
    ['manifest.json', JSON.stringify({ format: 'yuxi-project', formatVersion: 2, appVersion, exportedAt: now, project: project.name })],
    ['project.json', JSON.stringify(project)],
    ['photos.json', JSON.stringify(photos)],
    ['models.json', JSON.stringify([{ meta, model }])],
    ...photos.flatMap((p): [string, ArrayBuffer][] => {
      const f = files.find((x) => x.id === p.id)!
      return [[`photos/${p.file}`, f.file], [`photos/${p.thumbnail}`, f.thumbnail], [`photos/${p.original}`, f.original]]
    }),
  ])
}
