// Writes an MP4 file with one H.264 track and one AAC track, both already
// encoded. The index goes before the media, so the file starts playing while
// it is still arriving (a chat, a web page).

type Bytes = Uint8Array<ArrayBuffer>
type Part = Bytes | number[]

const u8 = (...n: number[]) => n
const u16 = (...n: number[]) => n.flatMap((v) => [(v >>> 8) & 255, v & 255])
const u32 = (...n: number[]) => n.flatMap((v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255])
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))

function join(parts: Part[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

function box(type: string, ...parts: Part[]): Bytes {
  const size = 8 + parts.reduce((n, p) => n + p.length, 0)
  return join([u32(size), ascii(type), ...parts])
}
/** A box with version and flags. */
const full = (type: string, version: number, flags: number, ...parts: Part[]) => box(type, u32((version << 24) | flags), ...parts)

export interface VideoSample {
  data: Bytes
  key: boolean
  /** Which frame it shows, counted from 0. Samples come in decoding order. */
  frame: number
}
export interface VideoTrack {
  width: number
  height: number
  fps: number
  /** `avcC` content: the decoder's configuration. */
  config: Bytes
  samples: VideoSample[]
  colorSpace?: VideoColorSpaceInit
}
export interface AudioTrack {
  sampleRate: number
  channels: number
  /** AudioSpecificConfig of the decoder. */
  config: number[]
  /** AAC frames of 1024 samples. */
  frames: Bytes[]
}

const AAC_FRAME = 1024
const SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000]

/** Takes apart an `.aac` file (ADTS): its frames go into the video as they are, without encoding them again. */
export function readAac(file: Bytes): AudioTrack {
  const frames: Bytes[] = []
  let [rate, channels, profile] = [0, 0, 0]
  for (let at = 0; at + 7 <= file.length; ) {
    if (file[at] !== 0xff || (file[at + 1] & 0xf0) !== 0xf0) throw new Error('not an ADTS file')
    const header = file[at + 1] & 1 ? 7 : 9
    const length = ((file[at + 3] & 3) << 11) | (file[at + 4] << 3) | (file[at + 5] >> 5)
    if (length <= header || at + length > file.length) break
    profile = (file[at + 2] >> 6) + 1
    rate = (file[at + 2] >> 2) & 15
    channels = ((file[at + 2] & 1) << 2) | (file[at + 3] >> 6)
    frames.push(file.slice(at + header, at + length))
    at += length
  }
  if (frames.length === 0) throw new Error('empty ADTS file')
  return { sampleRate: SAMPLE_RATES[rate], channels, config: [(profile << 3) | (rate >> 1), ((rate & 1) << 7) | (channels << 3)], frames }
}

/** Ticks per frame: the track's clock runs at `fps * TICKS`. */
const TICKS = 512
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)

/** Codes of ISO/IEC 23091-2 for what an encoder says about its colours. */
const PRIMARIES: Record<string, number> = { bt709: 1, bt470bg: 5, smpte170m: 6 }
const TRANSFER: Record<string, number> = { bt709: 1, smpte170m: 6, 'iec61966-2-1': 13 }
const COEFFICIENTS: Record<string, number> = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6 }

function colourBox(c: VideoColorSpaceInit | undefined): Part {
  if (!c) return []
  return box('colr', ascii('nclx'), u16(PRIMARIES[c.primaries ?? ''] ?? 2, TRANSFER[c.transfer ?? ''] ?? 2, COEFFICIENTS[c.matrix ?? ''] ?? 2), u8(c.fullRange ? 0x80 : 0))
}

/** Runs of equal consecutive values: `[count, value]`. */
function runs(values: number[]): [number, number][] {
  const out: [number, number][] = []
  for (const v of values) {
    const last = out[out.length - 1]
    if (last && last[1] === v) last[0]++
    else out.push([1, v])
  }
  return out
}

interface Track {
  timescale: number
  duration: number
  /** Samples grouped by the second they belong to: each group is stored in one piece. */
  chunks: Bytes[][]
  /** The track's header, media header and sample description. */
  tkhd: Part
  handler: [type: string, name: string]
  header: Part
  description: Part
  timing: Part[]
}

function trackBox(t: Track, offsets: number[]): Bytes {
  const sizes = t.chunks.flat().map((s) => s.length)
  const perChunk = t.chunks.map((c) => c.length)
  const changes = perChunk.flatMap((n, i) => (i === 0 || perChunk[i - 1] !== n ? [[i + 1, n, 1]] : []))
  return box(
    'trak',
    t.tkhd,
    box(
      'mdia',
      full('mdhd', 0, 0, u32(0, 0, t.timescale, t.duration), u16(0x55c4, 0)),
      full('hdlr', 0, 0, u32(0), ascii(t.handler[0]), u32(0, 0, 0), ascii(t.handler[1]), u8(0)),
      box(
        'minf',
        t.header,
        box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
        box(
          'stbl',
          full('stsd', 0, 0, u32(1), t.description),
          ...t.timing,
          full('stsc', 0, 0, u32(changes.length), changes.flatMap((c) => u32(...c))),
          full('stsz', 0, 0, u32(0, sizes.length), sizes.flatMap((n) => u32(n))),
          full('stco', 0, 0, u32(offsets.length), offsets.flatMap((n) => u32(n))),
        ),
      ),
    ),
  )
}

const tkhd = (id: number, durationMs: number, sound: boolean, width = 0, height = 0) =>
  full('tkhd', 0, 3, u32(0, 0, id, 0, durationMs, 0, 0), u16(0, 0, sound ? 0x100 : 0, 0), MATRIX, u32(width << 16, height << 16))

/** Descriptor of the MPEG-4 systems: a tag, its length and its content. */
const descriptor = (tag: number, content: number[]) => [tag, content.length, ...content]

export function writeMp4(video: VideoTrack, audio: AudioTrack): Bytes {
  const frames = video.samples.length
  const videoMs = Math.round((frames * 1000) / video.fps)
  const audioMs = Math.round((audio.frames.length * AAC_FRAME * 1000) / audio.sampleRate)

  // Frames may be decoded in another order than they are shown in: the whole
  // track is then shown a little later, so that none is shown before it is decoded.
  const early = Math.max(0, ...video.samples.map((s, i) => i - s.frame))
  const shifts = video.samples.map((s, i) => (s.frame - i + early) * TICKS)
  const keys = video.samples.flatMap((s, i) => (s.key ? [i + 1] : []))
  const second = <T,>(items: T[], perSecond: number) => {
    const out: T[][] = []
    for (let i = 0; i < items.length; i++) (out[Math.floor(i / perSecond)] ??= []).push(items[i])
    return out
  }
  const tracks: Track[] = [
    {
      timescale: video.fps * TICKS,
      duration: frames * TICKS,
      chunks: second(video.samples.map((s) => s.data), video.fps),
      tkhd: tkhd(1, videoMs, false, video.width, video.height),
      handler: ['vide', 'Video'],
      header: full('vmhd', 0, 1, u16(0, 0, 0, 0)),
      description: box(
        'avc1',
        u32(0), u16(0, 1), u32(0, 0, 0, 0), u16(video.width, video.height), u32(0x480000, 0x480000, 0), u16(1),
        new Array<number>(32).fill(0), u16(24, 0xffff),
        box('avcC', video.config),
        colourBox(video.colorSpace),
      ),
      timing: [
        full('stts', 0, 0, u32(1, frames, TICKS)),
        ...(shifts.some((s) => s !== 0) ? [full('ctts', 0, 0, u32(runs(shifts).length), runs(shifts).flatMap((r) => u32(...r)))] : []),
        full('stss', 0, 0, u32(keys.length, ...keys)),
      ],
    },
    {
      timescale: audio.sampleRate,
      duration: audio.frames.length * AAC_FRAME,
      chunks: second(audio.frames, Math.round(audio.sampleRate / AAC_FRAME)),
      tkhd: tkhd(2, audioMs, true),
      handler: ['soun', 'Audio'],
      header: full('smhd', 0, 0, u16(0, 0)),
      description: box(
        'mp4a',
        u32(0), u16(0, 1), u32(0, 0), u16(audio.channels, 16, 0, 0), u32(audio.sampleRate << 16),
        full('esds', 0, 0, descriptor(3, [...u16(2), 0, ...descriptor(4, [0x40, 0x15, 0, 0, 0, ...u32(0, 0), ...descriptor(5, audio.config)]), ...descriptor(6, [2])])),
      ),
      timing: [full('stts', 0, 0, u32(1, audio.frames.length, AAC_FRAME))],
    },
  ]

  // One second of each track after the other.
  const order: [track: number, chunk: number][] = []
  for (let i = 0; i < Math.max(...tracks.map((t) => t.chunks.length)); i++) tracks.forEach((t, k) => i < t.chunks.length && order.push([k, i]))

  const ftyp = box('ftyp', ascii('isom'), u32(0x200), ascii('isomiso2avc1mp41'))
  const moov = (offsets: number[][]) =>
    box('moov', full('mvhd', 0, 0, u32(0, 0, 1000, Math.max(videoMs, audioMs), 0x10000), u16(0x100, 0), u32(0, 0), MATRIX, u32(0, 0, 0, 0, 0, 0, 3)), ...tracks.map((t, k) => trackBox(t, offsets[k])))
  // The index has the same size whatever the offsets are: it is written once to measure it and once with them.
  let at = ftyp.length + moov(tracks.map((t) => t.chunks.map(() => 0))).length + 8
  const offsets: number[][] = tracks.map(() => [])
  const media: Bytes[] = []
  for (const [k, i] of order) {
    offsets[k].push(at)
    for (const sample of tracks[k].chunks[i]) {
      media.push(sample)
      at += sample.length
    }
  }
  return join([ftyp, moov(offsets), u32(8 + media.reduce((n, m) => n + m.length, 0)), ascii('mdat'), ...media])
}
