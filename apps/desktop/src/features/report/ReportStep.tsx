// Report step: previews what the client PDF will carry (two 3D captures of the
// design scenario, the warnings, the contents), issues it in the chosen
// language and keeps the history of generated reports.

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { ClapperboardIcon, FileDownIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Field, LoadingState, Notice, Section, SelectField, Spinner, SwitchField, Tip } from '@yuxi/ui/components/fields'
import { Viewer3D, type Viewer3DHandle } from '@yuxi/ui/features/viewer3d/Viewer3D'
import { LOCALE_NAMES, LOCALES, useLocale, useMessage, useT } from '@yuxi/ui/i18n'
import type { FlowField, Locale, ProjectBundle, ReportData } from '@yuxi/ui/lib/types'
import { usePreferences } from '@yuxi/ui/stores/preferences'
import { BlockerNotice, useBlocker } from '@/features/simulation/blocker'
import { ShareDialog } from '@/features/share/ShareDialog'
import { useShareDialog } from '@/features/share/store'
import { StepScroll } from '@/features/workspace/layout'
import { call, openFile } from '@/lib/api'
import { attempt, notify } from '@/lib/notify'
import { activeProposal } from '@/lib/proposals'
import { useShortcuts } from '@/lib/shortcuts'
import { useCatalog } from '@/stores/catalog'
import { useBundle, useProject } from '@/stores/project'
import { reportText } from './report-text'
import { ReportContents, ReportHistory, ReportSummary } from './ReportSidebar'
import { thermalImages } from './thermal-images'
import { VideoDialog } from './VideoDialog'
import type { FilmInput } from './video/film'

/** Changes when anything the report prints changes; not when the core only bumps the status or the date. */
function reportSignature(bundle: ProjectBundle): string {
  const project = JSON.stringify(bundle.project, (key, value) => (key === 'updatedAt' || key === 'status' ? undefined : value))
  const photos = bundle.photos.filter((p) => p.included || p.shot === 'thermal').map((p) => `${p.label}:${p.shot}:${p.thermal?.place ?? ''}:${p.thermal?.tempC ?? ''}`)
  return `${bundle.model?.version.version ?? 0}|${photos.join(',')}|${project}`
}

/** A viewer that is not ready yet must not fail the report: it just goes without that image. */
/** Whether the client report shows prices, kept on this computer. */
const PRICES_KEY = 'yuxi.report.prices'

function captureOf(viewer: RefObject<Viewer3DHandle | null>): string | undefined {
  try {
    return viewer.current?.capture() || undefined
  } catch {
    return undefined
  }
}

export default function ReportStep() {
  const t = useT('report')
  const tc = useT('common')
  const say = useMessage()
  const locale = useLocale()
  const units = usePreferences((s) => s.preferences.units)
  const bundle = useBundle()
  const refresh = useProject((s) => s.refresh)
  const catalog = useCatalog((s) => s.catalog)
  const loadCatalog = useCatalog((s) => s.load)
  useEffect(() => {
    loadCatalog()
  }, [loadCatalog])

  const blocked = useBlocker()
  const ready = !blocked
  const projectId = bundle.project.id
  const model = bundle.model?.model ?? null
  const [data, setData] = useState<ReportData | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(false)
  const [fields, setFields] = useState<{ before: FlowField | null; after: FlowField | null }>({ before: null, after: null })
  const [generating, setGenerating] = useState(false)
  const [reportLocale, setReportLocale] = useState<Locale>(locale)
  // Whether the PDF shows prices; kept on this computer.
  const [prices, setPrices] = useState(() => localStorage.getItem(PRICES_KEY) !== 'off')
  const changePrices = (on: boolean) => {
    localStorage.setItem(PRICES_KEY, on ? 'on' : 'off')
    setPrices(on)
  }
  const [tick, setTick] = useState(0)
  const before = useRef<Viewer3DHandle>(null)
  const after = useRef<Viewer3DHandle>(null)

  const signature = useMemo(() => reportSignature(bundle), [bundle])
  useEffect(() => {
    if (!ready) return setLoading(false)
    let current = true
    setLoading(true)
    call('report_data', { projectId })
      .then(async (d) => {
        if (!current) return
        setData(d)
        setError(null)
        // Gathering the report simulates again; the first time that moves the project forward.
        const status = useProject.getState().bundle?.project.status
        if (status === 'capture' || status === 'model') refresh().catch(() => undefined)
        const scenarioId = d.designScenarioId
        if (!scenarioId) return
        const fieldOf = (variant: 'current' | 'proposed') =>
          call('flow_field', { projectId, scenarioId, variant })
            .then((r) => r.field)
            .catch(() => null)
        const beforeField = await fieldOf('current')
        const afterField = d.proposal ? await fieldOf('proposed') : null
        if (current) setFields({ before: beforeField, after: afterField })
      })
      .catch((e: unknown) => {
        if (!current) return
        setData(null)
        setError(e)
      })
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => {
      current = false
    }
  }, [ready, projectId, signature, tick, refresh])

  const shown = ready ? data : null
  // The captures show the roof as the heat source it is, with its two readings in the design scenario.
  const roofOf = (results: ReportData['simulation']['current'] | null | undefined) => {
    const r = results?.find((x) => x.scenarioId === shown?.designScenarioId)
    return r ? { aboveC: r.roof.outerSurfaceTempC, belowC: r.roof.innerSurfaceTempC, heatFluxWm2: r.roof.heatFluxWm2, outdoorC: r.outdoorTempC, measured: false } : null
  }
  const unavailable = blocked?.text ?? (loading && !shown ? t('loadingData') : !shown ? t('generateUnavailable') : null)
  const generate = async () => {
    if (generating) return
    if (!shown) return void notify.info(unavailable ?? t('generateUnavailable'))
    setGenerating(true)
    await attempt(
      async () => {
        // The PDF generator is heavy: it is loaded only when needed.
        const { generatePdf } = await import('./pdf')
        const thermal = await thermalImages(shown.thermalPhotos)
        const pdfBase64 = generatePdf(shown, { before: captureOf(before), after: shown.proposal ? captureOf(after) : undefined, thermal }, reportText(reportLocale, units), prices)
        const saved = await call('report_save', { projectId, pdfBase64, prices })
        await refresh()
        await openFile(saved.path)
      },
      { success: t('generated') },
    )
    setGenerating(false)
  }

  const live = useRef(generate)
  live.current = generate

  // The video tells the change the proposal makes: without one there is nothing to tell.
  const [filming, setFilming] = useState(false)
  const filmed = shown?.proposal ? activeProposal(shown.project) : null
  const noVideo = unavailable ?? (filmed && shown?.simulation.proposed ? null : t('videoNeedsProposal'))
  const film = useMemo<FilmInput | null>(
    () => (shown && filmed && catalog && fields.before && fields.after ? { data: shown, proposal: filmed, catalog, fields, text: reportText(reportLocale, units) } : null),
    [shown, filmed, catalog, fields, reportLocale, units],
  )
  const openVideo = useRef(() => {})
  openVideo.current = () => (noVideo ? void notify.info(noVideo) : setFilming(true))
  const ts = useT('share')
  const sharing = useShareDialog((s) => s.open)
  const setSharing = useShareDialog((s) => s.setOpen)
  // Leaving the step closes the dialog with it.
  useEffect(() => () => useShareDialog.getState().setOpen(false), [])
  // Asked for from the header while there is nothing to publish: say what is missing instead of waiting in silence.
  const cannotShare = sharing && !shown && !loading ? (blocked?.text ?? (error ? t('generateUnavailable') : null)) : null
  useEffect(() => {
    if (!cannotShare) return
    notify.info(cannotShare)
    setSharing(false)
  }, [cannotShare, setSharing])
  useShortcuts(
    [
      { id: 'report-generate', keys: 'mod+enter', group: 'project', label: t('generate'), run: () => void live.current() },
      { id: 'report-video', keys: '', group: 'project', label: t('videoButton'), run: () => openVideo.current() },
      { id: 'report-share', keys: '', group: 'project', label: ts('shareButton'), run: () => setSharing(true) },
    ],
    [t, ts, setSharing],
  )
  const open = activeProposal(bundle.project)
  const shareProposal = shown?.proposal ? { id: shown.proposal.id, title: shown.proposal.title.trim() || shown.proposal.groups.map((g) => `${g.quantity} × ${g.name ?? g.modelId}`).concat(shown.proposal.coating ? [shown.proposal.coating.name ?? shown.proposal.coating.coatingId] : []).join(' + ') } : open && !shown ? { id: open.id, title: open.title.trim() } : null

  const scenario = bundle.project.scenarios.find((s) => s.id === shown?.designScenarioId) ?? null
  const frame = 'relative aspect-[1.61] overflow-hidden rounded-md bg-viewport'

  return (
    <div className="h-full" data-testid="report-step">
      <StepScroll width="wide">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="text-lg leading-tight font-semibold">{t('title')}</h2>
            <p className="max-w-2xl text-sm leading-snug text-muted-foreground">{t('description')}</p>
          </div>
          <div className="flex items-end gap-2">
            <SwitchField className="mb-1.5" checked={prices} onChange={changePrices} label={t('pricesSwitch')} description={t('pricesSwitchHint')} />
            <Field label={t('language')} className="w-36">
              <SelectField value={reportLocale} options={LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }))} onChange={setReportLocale} aria-label={t('languageHint')} />
            </Field>
            <Tip label={noVideo ?? t('videoHint')}>
              <span className="inline-flex">
                <Button variant="outline" data-testid="report-video" disabled={!!noVideo} onClick={() => setFilming(true)}>
                  <ClapperboardIcon />
                  {t('videoButton')}
                </Button>
              </span>
            </Tip>
            <Tip label={unavailable ?? t('generateHint')} keys={unavailable ? undefined : 'mod+enter'}>
              <span className="inline-flex">
                <Button data-testid="report-generate" disabled={!shown || generating} onClick={generate}>
                  {generating ? <Spinner /> : <FileDownIcon />}
                  {generating ? t('generating') : t('generate')}
                </Button>
              </span>
            </Tip>
          </div>
        </header>

        {blocked && <BlockerNotice blocker={blocked} />}
        {ready && !!error && (
          <Notice
            tone="danger"
            title={t('loadFailed')}
            action={
              <Button size="sm" variant="outline" onClick={() => setTick((n) => n + 1)}>
                {tc('retry')}
              </Button>
            }
          >
            {say(error)}
          </Notice>
        )}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="flex min-w-0 flex-col gap-4">
            {model && ready && (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <figure className="flex flex-col gap-2 rounded-xl border bg-card p-2.5">
                    <figcaption className="text-sm font-semibold">{t('beforeTitle')}</figcaption>
                    <div className={frame}>
                      <Viewer3D ref={before} bare model={model} field={fields.before} scenario={scenario} roof={roofOf(shown?.simulation.current)} />
                    </div>
                  </figure>
                  <figure className="flex flex-col gap-2 rounded-xl border bg-card p-2.5">
                    <figcaption className="text-sm font-semibold">{t('afterTitle')}</figcaption>
                    <div className={frame}>
                      {shown?.proposal ? (
                        <Viewer3D ref={after} bare model={model} proposal={activeProposal(shown.project)} catalog={catalog} field={fields.after} scenario={scenario} roof={roofOf(shown.simulation.proposed)} />
                      ) : (
                        <div className="flex size-full items-center justify-center text-sm text-muted-foreground">{loading && !shown ? <Spinner /> : t('noProposal')}</div>
                      )}
                    </div>
                  </figure>
                </div>
                <p className="text-xs leading-snug text-muted-foreground">{t('captureHint')}</p>
              </>
            )}
            {ready && loading && !shown && <LoadingState label={t('loadingData')} />}
            {shown && (
              <Section title={t('warningsTitle')} description={t('warningsHint')}>
                <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm leading-snug" data-testid="report-warnings">
                  {shown.warnings.map((warning, i) => (
                    <li key={`${warning.key}-${i}`}>{say(warning)}</li>
                  ))}
                </ul>
              </Section>
            )}
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            <ReportContents data={shown} prices={prices} />
            <ReportHistory projectId={projectId} reports={bundle.reports} />
            {shown && <ReportSummary data={shown} />}
          </div>
        </div>
      </StepScroll>
      <VideoDialog open={filming} onOpenChange={setFilming} project={bundle.project} input={film} />
      <ShareDialog
        open={sharing && !!shown}
        onOpenChange={setSharing}
        projectId={projectId}
        proposal={shareProposal}
        proposals={bundle.project.proposals.length}
        reports={bundle.reports}
        capture={() => captureOf(shown?.proposal ? after : before) ?? captureOf(before)}
      />
    </div>
  )
}
