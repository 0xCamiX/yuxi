// Turns a canvas into H.264 with the encoder of the system (WebCodecs), frame
// by frame and as fast as the computer can: nothing is recorded in real time.

import type { VideoSample, VideoTrack } from './mp4'

const CODEC = 'avc1.640028'
/** Keeps a video of the proposal, music included, under the 16 MB a chat app takes. */
const BITRATE = 2_300_000
const KEY_FRAME_EVERY_S = 2
/** Frames handed to the encoder ahead of the ones it has finished. */
const AHEAD = 6

/** The computer has no H.264 encoder the app can use. */
export class NoEncoderError extends Error {}

export interface Recording {
  canvas: HTMLCanvasElement
  fps: number
  frames: number
  draw: (frame: number) => void
  onProgress: (share: number) => void
  signal: AbortSignal
}

/** Lets the window answer and paint between frames; unlike a timer, it is not slowed down in a window behind others. */
function breathe(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      channel.port1.close()
      resolve()
    }
    channel.port2.postMessage(null)
  })
}

export async function recordCanvas({ canvas, fps, frames, draw, onProgress, signal }: Recording): Promise<VideoTrack> {
  const { width, height } = canvas
  const config: VideoEncoderConfig = { codec: CODEC, width, height, framerate: fps, bitrate: BITRATE, bitrateMode: 'variable', latencyMode: 'quality', avc: { format: 'avc' } }
  if (typeof VideoEncoder === 'undefined' || !(await VideoEncoder.isConfigSupported(config).catch(() => null))?.supported) throw new NoEncoderError()

  const samples: VideoSample[] = []
  let decoder: VideoDecoderConfig | undefined
  let failure: unknown
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      decoder ??= meta?.decoderConfig
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      samples.push({ data, key: chunk.type === 'key', frame: Math.round((chunk.timestamp * fps) / 1e6) })
    },
    error: (e) => (failure = e),
  })
  try {
    encoder.configure(config)
    for (let i = 0; i < frames; i++) {
      signal.throwIfAborted()
      if (failure) throw failure
      draw(i)
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) })
      encoder.encode(frame, { keyFrame: i % (KEY_FRAME_EVERY_S * fps) === 0 })
      frame.close()
      onProgress((i + 1) / frames)
      do await breathe()
      while (encoder.encodeQueueSize > AHEAD && !failure && !signal.aborted)
    }
    await encoder.flush()
    if (failure) throw failure
  } finally {
    if (encoder.state !== 'closed') encoder.close()
  }
  const description = decoder?.description
  if (!description || samples.length !== frames) throw new Error(`the encoder returned ${samples.length} of ${frames} frames`)
  const bytes = ArrayBuffer.isView(description) ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength) : new Uint8Array(description)
  return { width, height, fps, samples, config: Uint8Array.from(bytes), colorSpace: decoder?.colorSpace }
}
