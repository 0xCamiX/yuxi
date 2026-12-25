// The video of a proposal: it tells the story, sets the scene and records it
// with its music. Loaded only when a video is asked for.

import type { Catalog, VideoFormat } from '@yuxi/ui/lib/types'
import { readAac, writeMp4 } from './mp4'
import { FilmPage } from './page'
import { recordCanvas } from './record'
import { FilmScene } from './scene'
import { tellStory, type StoryInput } from './story'
import { DURATION_S } from './timeline'
import musicUrl from './soft-music.aac?url'

export { NoEncoderError } from './record'

const FPS = 30
const SIZE: Record<VideoFormat, [width: number, height: number]> = { horizontal: [1920, 1080], vertical: [1080, 1920] }

export interface FilmInput extends StoryInput {
  catalog: Catalog | null
}

export interface FilmOptions {
  format: VideoFormat
  /** Receives the canvas being recorded, to show it meanwhile. */
  onStart: (canvas: HTMLCanvasElement) => void
  /** 0 to 1. */
  onProgress: (share: number) => void
  signal: AbortSignal
}

/** Rejects with the reason of `signal` when it is cancelled, and with `NoEncoderError` where videos cannot be made. */
export async function makeFilm(input: FilmInput, { format, onStart, onProgress, signal }: FilmOptions): Promise<Uint8Array<ArrayBuffer>> {
  const { data, proposal, catalog, fields } = input
  const [width, height] = SIZE[format]
  const story = tellStory(input)
  const scenario = data.project.scenarios.find((s) => s.id === data.designScenarioId)!
  const inDesign = (results: typeof data.simulation.current) => results.find((r) => r.scenarioId === scenario.id)!
  const [page, music] = await Promise.all([
    FilmPage.open(story, format, width, height, data.branding),
    fetch(musicUrl).then(async (r) => readAac(new Uint8Array(await r.arrayBuffer()))),
  ])
  signal.throwIfAborted()
  const scene = new FilmScene(
    {
      model: data.model, proposal, catalog, scenario,
      before: { result: inDesign(data.simulation.current), field: fields.before },
      after: { result: inDesign(data.simulation.proposed ?? []), field: fields.after },
    },
    story, format, width, height,
  )
  try {
    onStart(page.canvas)
    const video = await recordCanvas({
      canvas: page.canvas, fps: FPS, frames: DURATION_S * FPS, onProgress, signal,
      draw: (frame) => {
        const t = frame / FPS
        scene.advance(1 / FPS)
        scene.draw(t, page.c)
        page.draw(t)
      },
    })
    return writeMp4(video, music)
  } finally {
    scene.dispose()
  }
}
