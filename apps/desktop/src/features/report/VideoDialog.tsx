// Creating the video of a proposal: the formats, how the recording goes (with
// the picture being recorded) and the videos the project already has, each of
// which can be opened or copied where the client's messages are written.

import { useCallback, useEffect, useRef, useState } from 'react'
import { ClapperboardIcon, DownloadIcon, PlayIcon } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@yuxi/ui/components/ui/button'
import { LoadingState, Notice, Spinner } from '@yuxi/ui/components/fields'
import { translate, useLocale, useT } from '@yuxi/ui/i18n'
import { formatDate } from '@yuxi/ui/lib/format'
import type { Locale, VideoFormat, VideoRecord } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { call, inTauri, openFile, pickSavePath } from '@/lib/api'
import { attempt, notify } from '@/lib/notify'
import { useSession } from '@/stores/session'
import type { FilmInput } from './video/film'
import { improves } from './video/story'
import { DURATION_S } from './video/timeline'

const FORMATS: VideoFormat[] = ['horizontal', 'vertical']
/** Name of the shape in the dictionary, and the hint that goes with it. */
const FORMAT_KEYS = { horizontal: ['videoHorizontal', 'videoHorizontalHint'], vertical: ['videoVertical', 'videoVerticalHint'] } as const
const formatName = (locale: Locale, format: VideoFormat) => translate(locale, 'report', FORMAT_KEYS[format][0])

const toBase64 = (bytes: Uint8Array<ArrayBuffer>) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve((reader.result as string).split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(new Blob([bytes]))
  })

/** Name for the client's copy: the project's, without the characters a file system may reject, and the shape. */
const copyName = (project: string, shape: string) => `${[project.replace(/[^\p{L}\p{N}_-]+/gu, ' ').trim(), shape.toLowerCase()].filter(Boolean).join(' - ')}.mp4`

export function VideoDialog({ open, onOpenChange, project, input }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  project: { id: string; name: string }
  /** What the video is made from; null while it is being worked out. */
  input: FilmInput | null
}) {
  const t = useT('report')
  const tc = useT('common')
  const locale = useLocale()
  const f = useUnits()
  const [videos, setVideos] = useState<VideoRecord[] | null>(null)
  const [chosen, setChosen] = useState<Record<VideoFormat, boolean>>({ horizontal: true, vertical: true })
  const [working, setWorking] = useState<{ format: VideoFormat; percent: number } | null>(null)
  const cancel = useRef<AbortController | null>(null)
  const preview = useRef<HTMLDivElement>(null)
  const formats = FORMATS.filter((format) => chosen[format])

  const reload = useCallback(async () => setVideos((await attempt(() => call('videos_list', { projectId: project.id }))) ?? []), [project.id])
  useEffect(() => {
    if (open) void reload()
  }, [open, reload])
  // Leaving the report stops the recording.
  useEffect(() => () => cancel.current?.abort(), [])

  const create = async () => {
    if (!input || working || formats.length === 0) return
    const stop = new AbortController()
    cancel.current = stop
    let made = 0
    await attempt(
      async () => {
        setWorking({ format: formats[0], percent: 0 })
        // The recorder brings its own scene, letters and music: it is loaded only when needed.
        const { makeFilm, NoEncoderError } = await import('./video/film')
        for (const format of formats) {
          setWorking({ format, percent: 0 })
          try {
            const mp4 = await makeFilm(input, {
              format,
              signal: stop.signal,
              onStart: (canvas) => {
                canvas.className = 'h-full w-auto max-w-full rounded-md object-contain'
                preview.current?.replaceChildren(canvas)
              },
              onProgress: (share) => {
                const percent = Math.floor(share * 100)
                setWorking((now) => (now?.percent === percent ? now : { format, percent }))
              },
            })
            await call('video_save', { projectId: project.id, format, mp4Base64: await toBase64(mp4) })
          } catch (e) {
            if (stop.signal.aborted) return void notify.info(t('videoCancelled'))
            if (e instanceof NoEncoderError) return void notify.error(t('videoUnsupported'))
            throw e
          }
          made++
          await reload()
        }
      },
    )
    preview.current?.replaceChildren()
    cancel.current = null
    setWorking(null)
    if (made > 0) notify.success(t.n('videoDone', made))
  }

  const play = (video: VideoRecord) => attempt(async () => openFile((await call('video_path', { projectId: project.id, file: video.file })).path))
  const saveCopy = (video: VideoRecord) =>
    attempt(async () => {
      const path = await pickSavePath(t('videoSaveTitle'), copyName(project.name, formatName(locale, video.format)), useSession.getState().info?.dataDir ?? '', 'mp4')
      if (!path) return
      const copy = await call('video_copy', { projectId: project.id, file: video.file, path })
      // In a browser the bridge leaves the copy in its data folder: download it from there.
      if (!inTauri) await openFile(copy.path)
      notify.success(t('videoSaved'), copy.path)
    })

  return (
    // While it records only Cancel closes anything: a stray click must not lose the video. The backdrop is
    // not blurred meanwhile: blurring it again for every frame of the preview makes the recording a third slower.
    <Dialog open={open} onOpenChange={(next) => (next || !working) && onOpenChange(next)}>
      <DialogContent
        className="flex max-h-[92vh] flex-col sm:max-w-xl"
        overlayClassName={working ? 'bg-black/40 supports-backdrop-filter:backdrop-blur-none' : undefined}
        showCloseButton={!working}
        data-testid="video-dialog"
      >
        <DialogHeader>
          <DialogTitle>{t('videoTitle')}</DialogTitle>
          <DialogDescription>{t('videoDescription', { seconds: DURATION_S })}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-col gap-5 overflow-y-auto">
          {working ? (
            <div className="flex flex-col gap-3" data-testid="video-progress">
              <div ref={preview} className="flex h-72 items-center justify-center rounded-lg bg-viewport p-2" />
              <div className="flex flex-col gap-1.5">
                <p className="flex items-center gap-2 text-sm font-medium" aria-live="polite">
                  <Spinner />
                  <span className="tabular-nums">{t('videoWorking', { format: t(FORMAT_KEYS[working.format][0]).toLowerCase(), percent: working.percent })}</span>
                </p>
                <div role="progressbar" aria-valuenow={working.percent} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full bg-primary" style={{ width: `${working.percent}%` }} />
                </div>
                <p className="text-xs text-muted-foreground">{t('videoWorkingHint')}</p>
              </div>
            </div>
          ) : (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-semibold">{t('videoFormat')}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {FORMATS.map((format) => (
                  <label
                    key={format}
                    className={cn('flex cursor-pointer items-center gap-3 rounded-lg border bg-card p-3 has-focus-visible:ring-2 has-focus-visible:ring-ring', chosen[format] && 'border-primary bg-primary/5')}
                  >
                    <input type="checkbox" className="size-4 accent-primary outline-none" checked={chosen[format]} onChange={(e) => setChosen({ ...chosen, [format]: e.target.checked })} data-testid={`video-${format}`} />
                    <span className="flex size-9 shrink-0 items-center justify-center" aria-hidden>
                      <span className={cn('rounded-sm border-2 border-current text-muted-foreground', format === 'horizontal' ? 'h-5 w-9' : 'h-9 w-5', chosen[format] && 'text-primary')} />
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="text-sm font-medium">{t(FORMAT_KEYS[format][0])}</span>
                      <span className="text-xs leading-snug text-muted-foreground">{t(FORMAT_KEYS[format][1])}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {!input && !working && <Notice>{t('videoLoading')}</Notice>}
          {input && !working && !improves(input.data) && <Notice tone="warning">{t('videoNoGain')}</Notice>}

          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">{t('videoListTitle')}</h3>
            {videos === null ? (
              <LoadingState />
            ) : videos.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('videoListEmpty')}</p>
            ) : (
              <ul className="flex flex-col gap-2" data-testid="video-list">
                {videos.map((video) => (
                  <li key={video.file} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3">
                    <span className="flex flex-col">
                      <span className="text-sm font-medium">{formatDate(video.createdAt, locale, true)}</span>
                      <span className="text-xs text-muted-foreground">{t('videoMeta', { format: t(FORMAT_KEYS[video.format][0]), size: f.num(video.sizeBytes / 1e6, 1) })}</span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <Button variant="outline" size="sm" onClick={() => void play(video)}>
                        <PlayIcon />
                        {tc('open')}
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => void saveCopy(video)}>
                        <DownloadIcon />
                        {t('videoSaveCopy')}
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <DialogFooter>
          {working ? (
            <Button variant="outline" onClick={() => cancel.current?.abort()} data-testid="video-cancel">
              {tc('cancel')}
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                {tc('close')}
              </Button>
              <Button onClick={() => void create()} disabled={!input || formats.length === 0} data-testid="video-create">
                <ClapperboardIcon />
                {t('videoButton')}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
