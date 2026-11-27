// Step 2: the photos of the visit. Import them (picker or drag and drop),
// match them to the capture guide and start the AI reconstruction, or skip
// the AI and start from an empty model.

import { useEffect, useRef, useState } from 'react'
import { cn } from 'cn'
import { BoxIcon, ImagePlusIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Notice, Section, Spinner } from '@yuxi/ui/components/fields'
import { useMessage, useT } from '@yuxi/ui/i18n'
import type { Photo } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { Progress } from '@/components/ui/progress'
import { confirm } from '@/components/shell'
import { call, onFileDrop, pickPhotos } from '@/lib/api'
import { attempt } from '@/lib/notify'
import { useShortcuts } from '@/lib/shortcuts'
import { useBundle, useProject } from '@/stores/project'
import { useSession } from '@/stores/session'
import { StepScroll } from '@/features/workspace/layout'
import { useWorkspaceNav } from '@/features/workspace/navigation'
import { ReasonTip } from '@/features/workspace/ReasonTip'
import { hasSiteMeasurements } from '@/features/workspace/step-state'
import { CaptureGuide } from './CaptureGuide'
import { Lightbox } from './Lightbox'
import { PhotoCard } from './PhotoCard'
import { ReconstructionPanel } from './ReconstructionPanel'

interface ImportFailure {
  file: string
  /** A core error (`AppErrorJson` or `ApiError`), rendered in the user's language. */
  error: unknown
}

export default function PhotosStep() {
  const t = useT('photos')
  const say = useMessage()
  const f = useUnits()
  const bundle = useBundle()
  const refresh = useProject((s) => s.refresh)
  const saveProject = useProject((s) => s.saveProject)
  const run = useProject((s) => s.run)
  const goTo = useWorkspaceNav((s) => s.goTo)
  const lists = useSession((s) => s.lists)
  const { project, photos } = bundle
  const projectId = project.id
  const maxPhotos = lists?.maxPhotos ?? 40
  const [hover, setHover] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [failures, setFailures] = useState<ImportFailure[]>([])
  const [enlarged, setEnlarged] = useState<string | null>(null)
  const [creatingBase, setCreatingBase] = useState(false)
  const importing = useRef(false)

  const importPaths = async (paths: string[]) => {
    if (paths.length === 0 || importing.current) return
    importing.current = true
    const failed: ImportFailure[] = []
    // One by one, to show progress: shrinking a 12 MP photo takes about a second.
    for (let i = 0; i < paths.length; i++) {
      setProgress({ done: i, total: paths.length })
      try {
        const result = await call('photos_import', { projectId, paths: [paths[i]] })
        failed.push(...result.errors)
      } catch (error) {
        failed.push({ file: paths[i].split(/[\\/]/).pop() ?? paths[i], error })
      }
    }
    setProgress(null)
    setFailures(failed)
    importing.current = false
    await attempt(refresh)
  }
  const atLimit = photos.length >= maxPhotos
  const choose = async () => {
    if (importing.current || atLimit) return
    const paths = await attempt(() => pickPhotos(t('pickTitle')))
    if (paths) await importPaths(paths)
  }
  const actions = useRef({ importPaths, choose })
  actions.current = { importPaths, choose }

  useEffect(() => onFileDrop((paths) => actions.current.importPaths(paths), setHover), [])
  useShortcuts([{ id: 'photos-import', keys: 'i', group: 'project', label: t('scImport'), run: () => actions.current.choose() }], [t])

  const update = (photo: Photo, changes: { shot?: string; included?: boolean }) =>
    attempt(async () => {
      await call('photo_update', { id: photo.id, ...changes })
      await refresh()
    })
  const remove = async (photo: Photo) => {
    if (!(await confirm({ title: t('deleteTitle', { label: photo.label }), description: t('deleteText'), confirmLabel: t('deletePhoto', { label: photo.label }), destructive: true }))) return
    await attempt(async () => {
      await call('photo_delete', { id: photo.id })
      await refresh()
    })
  }
  const skipShot = (shot: string, skipped: boolean) => {
    const others = project.skippedShots.filter((s) => s !== shot)
    attempt(() => saveProject({ ...project, skippedShots: skipped ? [...others, shot] : others }))
  }

  const measured = hasSiteMeasurements(bundle)
  const createBase = async () => {
    if (bundle.model && !(await confirm({ title: t('baseReplaceTitle'), description: t('baseReplaceText'), confirmLabel: t('baseReplaceConfirm') }))) return
    setCreatingBase(true)
    const created = await attempt(() => run('model_create_base', { projectId }).then(() => true))
    setCreatingBase(false)
    if (created) goTo('model')
  }

  const included = photos.filter((p) => p.included).length
  const importButton = (
    <ReasonTip reason={atLimit && t('limitReached', { max: maxPhotos })} label={t('scImport')} keys="i">
      <Button variant={photos.length === 0 ? 'default' : 'outline'} disabled={progress !== null || atLimit} onClick={choose} data-testid="photos-import">
        {progress ? <Spinner /> : <ImagePlusIcon />}
        {t('choose')}
      </Button>
    </ReasonTip>
  )

  return (
    <StepScroll width="wide">
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_23rem]" data-testid="photos-step">
        <div className="flex min-w-0 flex-col gap-4">
          <div
            className={cn('flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 text-center transition-colors', photos.length === 0 ? 'py-10' : 'py-4', hover ? 'border-primary bg-primary/5' : 'bg-card')}
            data-testid="photos-dropzone"
            data-hover={hover || undefined}
          >
            <h2 className="text-sm font-semibold">{hover ? t('dropActive') : t('dropTitle')}</h2>
            <p className="max-w-xl text-xs leading-snug text-muted-foreground">{t('dropText', { max: maxPhotos })}</p>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
              {importButton}
              {photos.length > 0 && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t.n('count', photos.length)} · {t('includedCount', { count: f.num(included) })}
                </span>
              )}
            </div>
            {progress && (
              <div className="mt-2 flex w-full max-w-sm flex-col gap-1" role="status">
                <Progress value={(100 * progress.done) / progress.total} />
                <span className="text-xs text-muted-foreground tabular-nums">{t('importing', { current: progress.done + 1, total: progress.total })}</span>
              </div>
            )}
          </div>

          {failures.length > 0 && (
            <Notice
              tone="warning"
              title={t('importErrorsTitle')}
              action={
                <Button variant="ghost" size="sm" onClick={() => setFailures([])}>
                  {t('dismiss')}
                </Button>
              }
            >
              <ul className="list-disc pl-4" data-testid="photos-import-errors">
                {failures.map((failure, i) => (
                  <li key={i}>
                    <span className="font-medium text-foreground">{failure.file}</span>: {say(failure.error)}
                  </li>
                ))}
              </ul>
            </Notice>
          )}

          {photos.length === 0 ? (
            <p className="rounded-xl border border-dashed px-6 py-8 text-center text-sm text-muted-foreground">{t('emptyText')}</p>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] gap-3" data-testid="photos-grid">
              {photos.map((photo) => (
                <PhotoCard key={photo.id} photo={photo} shots={lists?.shots ?? []} onEnlarge={() => setEnlarged(photo.id)} onUpdate={(changes) => update(photo, changes)} onDelete={() => remove(photo)} />
              ))}
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <CaptureGuide guide={bundle.guide} hasPhotos={photos.length > 0} onSkip={skipShot} />
          <ReconstructionPanel bundle={bundle} />
          <Section title={t('baseTitle')} description={t('baseDescription')}>
            <ReasonTip reason={!measured && t('baseNeedsMeasurements')}>
              <Button variant="outline" disabled={!measured || creatingBase} onClick={createBase} data-testid="model-create-base">
                {creatingBase ? <Spinner /> : <BoxIcon />}
                {t('baseCreate')}
              </Button>
            </ReasonTip>
            {!measured && (
              <p className="mt-2 text-xs text-muted-foreground">
                {t('baseNeedsMeasurements')}{' '}
                <Button variant="link" size="xs" className="h-auto p-0" onClick={() => goTo('site')}>
                  {t('goToSite')}
                </Button>
              </p>
            )}
          </Section>
        </div>
      </div>
      <Lightbox photos={photos} photoId={enlarged} onChange={setEnlarged} />
    </StepScroll>
  )
}
