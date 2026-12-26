// What a client sees when they open a shared link: the study in plain words,
// phone first. It only draws the snapshot the desktop app published; every
// figure was computed there, by the engine.

import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { cn } from 'cn'
import { BookOpenIcon, CircleHelpIcon, FileDownIcon } from 'lucide-react'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { TooltipProvider } from '@yuxi/ui/components/ui/tooltip'
import { listenOnWindow, ViewportHostProvider, type ViewportHost } from '@yuxi/ui/components/viewport'
import { RoofPlan } from '@yuxi/ui/features/proposal/RoofPlan'
import { useScenarioName } from '@yuxi/ui/features/simulation/labels'
import { peakAndAverage } from '@yuxi/ui/features/simulation/peak-and-average'
import { LOCALE_NAMES, LOCALES, useMessage, useT } from '@yuxi/ui/i18n'
import { formatDate } from '@yuxi/ui/lib/format'
import { isOnRoof } from '@yuxi/ui/lib/geometry'
import { installedFanUnits } from '@yuxi/ui/lib/installed-fans'
import { SHARE_FILES, type BuildingModel, type Locale, type Proposal, type ReportData, type ReportPhase, type ReportPhases, type ShareSnapshot, type SharedOption, type SimResult, type StageItem } from '@yuxi/ui/lib/types'
import { METRIC, useUnits } from '@yuxi/ui/lib/units'
import { usePreferences } from '@yuxi/ui/stores/preferences'
import { GUIDE_PATH } from '../guide/path'
import type { Variant } from './Scene'
import { SceneHelp } from './SceneHelp'

const Scene = lazy(() => import('./Scene'))

/** Black or white, whichever reads on the organization's accent colour. */
function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.6 ? '#10181c' : '#ffffff'
}

function Section({ title, hint, children, testId }: { title: string; hint?: string; children: ReactNode; testId?: string }) {
  return (
    <section className="flex flex-col gap-3" data-testid={testId}>
      <header className="flex flex-col gap-0.5">
        <h2 className="text-lg font-semibold">{title}</h2>
        {hint && <p className="text-sm leading-snug text-muted-foreground">{hint}</p>}
      </header>
      {children}
    </section>
  )
}

function Figure({ label, value, foot, tone }: { label: string; value: ReactNode; foot?: ReactNode; tone?: 'good' | 'short' }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border bg-card px-4 py-3">
      <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</span>
      <span className={cn('text-2xl leading-tight font-semibold tabular-nums', tone === 'good' && 'text-success', tone === 'short' && 'text-warning')}>{value}</span>
      {foot && <span className="text-xs leading-snug text-muted-foreground">{foot}</span>}
    </div>
  )
}

/** A plan of turbines: the stage's own, and dimmed, those already there from phase 1. */
const planOf = (own: [number, number][], before: [number, number][] = []): Proposal => {
  const group = (positions: [number, number][]) => ({ modelId: '', quantity: positions.length, neckHeightM: 0, strategy: 'manual' as const, positions, baseId: null })
  return { id: '', title: '', status: 'draft', groups: before.length > 0 ? [group(before), group(own)] : [group(own)], inletLouvers: [], supplyFans: [], roofCoating: null, includesLabor: false, note: '' }
}

/** Phase 1, what phase 2 adds and the finished project: each with its plan and how much cooler the building gets. */
function PhasesSection({ phases, model, today, prices, money }: { phases: ReportPhases; model: BuildingModel; today: SimResult | null; prices: boolean; money: (v: number | null) => string }) {
  const t = useT('share')
  const f = useUnits()
  const outcome = (stage: ReportPhase) => {
    const design = stage.design
    if (!design) return null
    const drop = today ? today.indoorTempC - design.indoorTempC : null
    return (
      <div className="grid grid-cols-2 gap-2">
        <Figure label={t('pagePhaseAch')} value={f.num(design.ach, 1)} foot={today ? t('pagePhaseToday', { value: f.num(today.ach, 1) }) : undefined} />
        <Figure
          label={t('pagePhaseIndoor')}
          value={f.temp(design.indoorTempC)}
          tone={drop !== null && drop > 0.05 ? 'good' : undefined}
          foot={drop === null ? undefined : drop > 0.05 ? t('pagePhaseDrop', { drop: f.num(drop, 1), today: f.temp(today!.indoorTempC) }) : t('pagePhaseNoDrop', { today: f.temp(today!.indoorTempC) })}
        />
      </div>
    )
  }
  const stage = (title: string, what: string, plan: Proposal, cost: number | null, result: ReactNode, testId: string) => (
    <div className="flex flex-col gap-2.5 rounded-xl border bg-card p-3" data-testid={testId}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold">{title}</h3>
        {prices && <span className="text-sm text-muted-foreground tabular-nums">{money(cost)}</span>}
      </div>
      <p className="text-sm">{what}</p>
      {plan.groups.some((g) => g.positions.length > 0) && (
        <div className="relative h-40 rounded-lg border bg-background p-2 sm:h-52">
          <div className="absolute inset-2">
            <RoofPlan model={model} proposal={plan} selectedGroup={plan.groups.length - 1} />
          </div>
        </div>
      )}
      {result}
    </div>
  )
  const count = (s: ReportPhase) => t.n('pagePhaseTurbines', s.turbines)
  return (
    <Section title={t('pagePhasesTitle')} hint={t('pagePhasesHint', { share: f.num(phases.share * 100, 0) })} testId="share-phases">
      {stage(t('pagePhaseFirst'), count(phases.first), planOf(phases.first.positions), phases.first.cost, outcome(phases.first), 'share-phase-first')}
      {stage(
        t('pagePhaseSecond'),
        t('pagePhaseAdds', { what: count(phases.second) }),
        planOf(phases.second.positions, phases.first.positions),
        phases.second.cost,
        phases.complete.design && (
          <>
            <p className="text-xs text-muted-foreground">{t('pagePhaseWithBoth')}</p>
            {outcome(phases.complete)}
          </>
        ),
        'share-phase-second',
      )}
      {stage(t('pagePhaseComplete'), count(phases.complete), planOf(phases.complete.positions), phases.complete.cost, outcome(phases.complete), 'share-phase-complete')}
    </Section>
  )
}

interface QuoteRow {
  name: string
  quantity: string
  unit: number | null
  subtotal: number | null
}

/** What the open proposal costs, line by line, with its labour when it is quoted with it. */
function Quote({ details, currency, money }: { details: NonNullable<ReportData['proposal']>; currency: string; money: (v: number | null) => string }) {
  const t = useT('share')
  const f = useUnits()
  const row = (name: string, quantity: number, unit: number | null, perArea = false): QuoteRow => ({ name, quantity: perArea ? f.area(quantity, 0) : f.num(quantity, 0), unit, subtotal: unit === null ? null : unit * quantity })
  const total = (rows: QuoteRow[]) => rows.reduce<number | null>((sum, r) => (sum === null || r.subtotal === null ? null : sum + r.subtotal), 0)

  const equipment: QuoteRow[] = details.groups
    .filter((g) => g.quantity > 0)
    .flatMap((g) => [row(g.name ?? g.modelId, g.quantity, g.price), ...(g.base ? [row(g.base.name, g.quantity, g.base.price)] : [])])
  const paint = details.coating
  if (paint) equipment.push(row(t('pagePaintPerArea', { name: paint.name ?? paint.coatingId }), paint.areaM2, paint.pricePerM2, true))
  // One row per kind of supply fan: the same catalog model, or the same flow and quoted price.
  const kinds = new Map<string, { name: string; price: number | null; count: number }>()
  for (const fan of details.supplyFans ?? []) {
    const model = fan.modelId ? details.fanNames?.[fan.modelId] : undefined
    const key = model ? `model|${fan.modelId}` : `${fan.flowM3h}|${fan.price}`
    kinds.set(key, { name: model ?? t('pageQuoteFan', { flow: f.flow(fan.flowM3h) }), price: fan.price, count: (kinds.get(key)?.count ?? 0) + 1 })
  }
  for (const kind of kinds.values()) equipment.push(row(kind.name, kind.count, kind.price))

  const itemName = (item: StageItem) => item.name || (item.kind === 'supply_fan' ? t('pageQuoteFanUnnamed') : '')
  const labor = (details.labor?.items ?? []).map((item) => row(t('pageLaborOf', { name: item.kind === 'coating' ? t('pagePaintPerArea', { name: item.name }) : itemName(item) }), item.quantity, item.unitPrice, item.kind === 'coating'))
  const missing = labor.length > 0 ? [...new Set((details.labor?.missing ?? []).map(itemName))] : []

  const line = (r: QuoteRow, key: string) => (
    <TableRow key={key}>
      <TableCell className="pl-4 whitespace-normal">
        {r.name}
        {/* On a phone the unit price goes below the name, so that the subtotals fit. */}
        <span className="block text-xs text-muted-foreground tabular-nums sm:hidden">
          {t('pageColUnit')}: {money(r.unit)}
        </span>
      </TableCell>
      <TableCell className="text-right tabular-nums">{r.quantity}</TableCell>
      <TableCell className="hidden text-right tabular-nums sm:table-cell">{money(r.unit)}</TableCell>
      <TableCell className="pr-4 text-right tabular-nums">{money(r.subtotal)}</TableCell>
    </TableRow>
  )
  const subtotal = (name: string, value: number | null) => (
    <TableRow className="bg-muted/40 font-medium">
      <TableCell className="pl-4 whitespace-normal" colSpan={2}>
        {name}
      </TableCell>
      <TableCell className="hidden sm:table-cell" />
      <TableCell className="pr-4 text-right tabular-nums">{money(value)}</TableCell>
    </TableRow>
  )
  return (
    <Section title={t('pageQuoteTitle')} hint={t(labor.length > 0 ? 'pageQuoteHintLabor' : 'pageQuoteHint')} testId="share-quote">
      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">{t('pageColItem')}</TableHead>
              <TableHead className="text-right">{t('pageColQuantity')}</TableHead>
              <TableHead className="hidden text-right sm:table-cell">{t('pageColUnit')}</TableHead>
              <TableHead className="pr-4 text-right">{t('pageColSubtotal')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {equipment.map((r, i) => line(r, `equipment-${i}`))}
            {labor.length > 0 && subtotal(t('pageQuoteEquipment'), total(equipment))}
            {labor.map((r, i) => line(r, `labor-${i}`))}
            {labor.length > 0 && subtotal(t('pageQuoteLabor'), total(labor))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="pl-4 whitespace-normal" colSpan={2}>
                {t(labor.length > 0 ? 'pageTotalLabor' : 'pageTotal', { currency })}
              </TableCell>
              <TableCell className="hidden sm:table-cell" />
              <TableCell className="pr-4 text-right tabular-nums">{money(details.cost)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
      {missing.length > 0 && <p className="text-xs text-muted-foreground">{t('pageLaborMissing', { list: missing.join(', ') })}</p>}
    </Section>
  )
}

const resultOf = (results: SimResult[] | null, scenarioId: string | undefined) => results?.find((r) => r.scenarioId === scenarioId) ?? null

export default function ShareViewer({ token }: { token: string }) {
  const snapshot = useMemo(() => JSON.parse(document.getElementById('yuxi-snapshot')!.textContent!) as ShareSnapshot, [])
  // The page opens in the language the advisor chose, in metric units and light.
  useState(() => usePreferences.setState({ preferences: { locale: snapshot.locale, units: METRIC, theme: 'light' } }))
  const locale = usePreferences((s) => s.preferences.locale)
  const setLocale = (next: Locale) => {
    document.documentElement.lang = next
    usePreferences.setState((s) => ({ preferences: { ...s.preferences, locale: next } }))
  }

  const t = useT('share')
  const f = useUnits()
  const say = useMessage()
  const scenarioName = useScenarioName()
  const { branding, project, proposalDetails: details } = snapshot
  const hasProposal = !!snapshot.proposed && !!details
  const [variant, setVariant] = useState<Variant>(hasProposal ? 'proposed' : 'current')
  // The simulation can fill the whole screen: the browser's full screen where it allows it, else the window.
  const [expanded, setExpanded] = useState(false)
  const sceneBox = useRef<HTMLDivElement>(null)
  // How to use the view: open in the page, and one press away on the whole screen, where it would take the view's place.
  const [helpInPage, setHelpInPage] = useState(true)
  const [helpOnScreen, setHelpOnScreen] = useState(false)
  const help = expanded ? helpOnScreen : helpInPage
  const toggleExpanded = () => {
    const next = !expanded
    setExpanded(next)
    if (next) sceneBox.current?.requestFullscreen?.().catch(() => undefined)
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined)
  }
  useEffect(() => {
    if (!expanded) return
    // Leaving the browser's full screen (Esc) leaves it here too; without it, Esc closes the expanded view.
    const onChange = () => !document.fullscreenElement && setExpanded(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.fullscreenElement && setExpanded(false)
    document.addEventListener('fullscreenchange', onChange)
    window.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [expanded])
  const host = useMemo<ViewportHost>(() => ({ expansion: { expanded, toggle: toggleExpanded }, bindKeys: listenOnWindow }), [expanded])

  const design = snapshot.scenarios.find((s) => s.id === snapshot.designScenarioId) ?? snapshot.scenarios[0]
  const today = resultOf(snapshot.current, design?.id)
  const proposed = resultOf(snapshot.proposed, design?.id)
  const target = snapshot.targetAch
  const both = peakAndAverage(snapshot.scenarios)
  const fromTo = (from: string, to: string | null) => (to === null ? from : t('pageFromTo', { from, to }))
  const money = (value: number | null) => (value === null ? t('pageToBeDefined') : f.money(value, snapshot.currency))
  const accent = /^#[0-9a-f]{6}$/i.test(branding.accentColor) ? branding.accentColor : '#0d6b80'
  const ink = inkOn(accent)
  const louverArea = details?.inletLouvers.reduce((sum, l) => sum + l.widthM * l.heightM, 0) ?? 0
  const turbineCount = details?.groups.reduce((n, g) => n + g.quantity, 0) ?? 0
  // Links published before supply fans existed come without them.
  const fans = details?.supplyFans ?? []
  const onSite = installedFanUnits(snapshot.model, snapshot.proposal?.installedFans)
  const fanFlow = fans.reduce((sum, fan) => sum + fan.flowM3h, 0)
  const optionTitle = (o: SharedOption) =>
    o.title ||
    [...o.turbines.map((x) => t('pageTurbines', { count: x.quantity, name: x.name })), (o.supplyFans ?? 0) > 0 && t.n('pageSupplyFans', o.supplyFans ?? 0, { flow: f.flow(o.supplyFlowM3h ?? 0) }), o.coating, (o.installedFans?.reversed ?? 0) > 0 && t.n('pageOptionReversed', o.installedFans?.reversed ?? 0), (o.installedFans?.suspended ?? 0) > 0 && t.n('pageOptionSuspended', o.installedFans?.suspended ?? 0)].filter(Boolean).join(' + ') ||
    t('pageOptionUntitled', { id: o.id })

  return (
    <TooltipProvider delayDuration={350}>
      <div data-testid="share-viewer">
        <header style={{ background: accent, color: ink }}>
          <div className="mx-auto flex max-w-4xl flex-col gap-4 px-4 pt-4 pb-7">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                {branding.logo && <img src={branding.logo} alt="" className="h-9 max-w-32 rounded bg-white object-contain p-1" />}
                <span className="truncate text-sm font-medium opacity-90">{branding.companyName ? t('pagePreparedBy', { company: branding.companyName }) : t('pageStudy')}</span>
              </div>
              <div role="group" aria-label={t('pageLanguage')} className="flex shrink-0 gap-1 text-xs">
                {LOCALES.map((l) => (
                  <button
                    key={l}
                    type="button"
                    aria-pressed={l === locale}
                    onClick={() => setLocale(l)}
                    className={cn('rounded-md px-2 py-1 font-medium', l === locale ? 'bg-black/20' : 'opacity-70 hover:opacity-100')}
                    data-testid={`share-locale-${l}`}
                  >
                    {LOCALE_NAMES[l]}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <p className="text-xs font-medium tracking-wide uppercase opacity-80">{t('pageStudy')}</p>
              <h1 className="text-2xl leading-tight font-semibold sm:text-3xl" data-testid="share-title">
                {project.name}
              </h1>
              <p className="text-sm opacity-90">{[project.client && t('pageFor', { client: project.client }), project.city].filter(Boolean).join(' · ')}</p>
              {details && (
                <span className="mt-1 self-start rounded-full bg-black/20 px-2.5 py-0.5 text-xs font-medium" data-testid="share-status">
                  {details.status === 'final' ? t('pageStatusFinal') : t('pageStatusDraft')}
                </span>
              )}
            </div>
          </div>
        </header>

        <main className="mx-auto flex max-w-4xl flex-col gap-9 px-4 py-7">
          {design && today && (
            <section className="flex flex-col gap-3" data-testid="share-summary">
              <p className="text-sm leading-snug text-muted-foreground">{t(design.kind === 'day_night' ? 'pageDesignAverage' : 'pageDesign', { wind: f.wind(design.windKmh), temp: f.temp(design.outdoorTempC) })}</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <Figure
                  label={t('pageBoxAch')}
                  value={fromTo(f.num(today.ach, 1), proposed ? f.num(proposed.ach, 1) : null)}
                  tone={proposed ? (proposed.ach >= target ? 'good' : 'short') : undefined}
                  foot={proposed ? t(proposed.ach >= target ? 'pageBoxAchMeets' : 'pageBoxAchMisses', { target: f.num(target, 1) }) : t('pageBoxAchTarget', { target: f.num(target, 1) })}
                />
                <Figure
                  label={t('pageBoxIndoor')}
                  value={fromTo(f.temp(today.indoorTempC), proposed ? f.temp(proposed.indoorTempC) : null)}
                  foot={t('pageBoxIndoorFoot', { temp: f.temp(today.outdoorTempC) })}
                />
                <Figure
                  label={t('pageBoxRoof')}
                  value={fromTo(f.temp(today.roof.outerSurfaceTempC, 0), proposed ? f.temp(proposed.roof.outerSurfaceTempC, 0) : null)}
                  foot={proposed ? t('pageBoxRoofFootBoth', { from: f.temp(today.roof.innerSurfaceTempC, 0), to: f.temp(proposed.roof.innerSurfaceTempC, 0) }) : t('pageBoxRoofFoot', { temp: f.temp(today.roof.innerSurfaceTempC, 0) })}
                />
              </div>
              {both && (
                <div className="overflow-x-auto rounded-xl border bg-card" data-testid="share-peak">
                  <Table aria-label={t('pagePeakTitle')}>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-4 whitespace-normal">{t('pagePeakTitle')}</TableHead>
                        <TableHead className="text-right">{t('pageColOutdoors')}</TableHead>
                        <TableHead className="pr-4 text-right">{t('pageColIndoor')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {([['pagePeak', both.peak], ['pageAverage', both.average]] as const).map(([label, scenario]) => {
                        const a = resultOf(snapshot.current, scenario.id)
                        const b = resultOf(snapshot.proposed, scenario.id)
                        return (
                          <TableRow key={label}>
                            <TableCell className="pl-4 font-medium whitespace-normal">{t(label)}</TableCell>
                            <TableCell className="text-right tabular-nums">{f.temp(scenario.outdoorTempC)}</TableCell>
                            <TableCell className="pr-4 text-right whitespace-normal tabular-nums">{fromTo(f.temp(a?.indoorTempC), b ? f.temp(b.indoorTempC) : null)}</TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                  <p className="border-t px-4 py-2.5 text-xs leading-snug text-muted-foreground">{t('pagePeakHint')}</p>
                </div>
              )}
              {/* In a tab of its own: the study stays open behind it. */}
              <a href={GUIDE_PATH[locale]} target="_blank" rel="noopener" className="flex items-center gap-2 self-start py-1 text-sm font-medium text-primary hover:underline" data-testid="share-guide">
                <BookOpenIcon className="size-4 shrink-0" aria-hidden />
                {t('pageGuide')}
              </a>
            </section>
          )}

          <Section title={t('pageSceneTitle')} hint={t('pageSceneHint')} testId="share-scene">
            <div ref={sceneBox} className={cn('flex flex-col gap-3', expanded && 'fixed inset-0 z-50 bg-background p-3')} data-testid="share-scene-box">
            <div className="flex flex-wrap items-center justify-between gap-2">
            {hasProposal && (
              <div role="group" aria-label={t('pageSceneShow')} className="flex gap-1 rounded-lg border bg-card p-1 text-sm">
                {(['current', 'proposed'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={v === variant}
                    onClick={() => setVariant(v)}
                    className={cn('rounded-md px-3 py-1.5 font-medium', v === variant ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
                    data-testid={`share-variant-${v}`}
                  >
                    {v === 'current' ? t('pageToday') : t('pageWithProposal')}
                  </button>
                ))}
              </div>
            )}
              <button
                type="button"
                aria-expanded={help}
                aria-controls="share-help"
                onClick={() => (expanded ? setHelpOnScreen(!help) : setHelpInPage(!help))}
                className={cn('flex items-center gap-1.5 rounded-lg border bg-card px-3 py-2 text-sm font-medium', help ? 'text-foreground' : 'text-muted-foreground hover:text-foreground')}
                data-testid="share-help"
              >
                <CircleHelpIcon className="size-4" aria-hidden />
                {t('pageHelpTitle')}
              </button>
            </div>
            <div className={cn('overflow-hidden rounded-xl border', expanded ? 'min-h-0 flex-1' : 'h-[62vh] min-h-80')}>
              <ViewportHostProvider value={host}>
                <Suspense fallback={<p className="flex h-full items-center justify-center text-sm text-muted-foreground">{t('pageSceneLoading')}</p>}>
                  <Scene snapshot={snapshot} token={token} variant={variant} expanded={expanded} />
                </Suspense>
              </ViewportHostProvider>
            </div>
            {help && (
              <SceneHelp
                id="share-help"
                expanded={expanded}
                compares={hasProposal}
                heat={snapshot.model.heatSources.some((h) => h.xM !== null && h.yM !== null)}
                air={snapshot.files.includes(variant === 'proposed' ? SHARE_FILES.fieldProposed : SHARE_FILES.fieldCurrent)}
                className={expanded ? 'max-h-[45%] shrink-0 overflow-y-auto' : undefined}
              />
            )}
            </div>
          </Section>

          <Section title={t('pageProposalTitle')} testId="share-proposal">
            {!details ? (
              <p className="text-sm text-muted-foreground">{t('pageProposalNone')}</p>
            ) : (
              <>
                {details.title.trim() && <p className="text-base font-medium">{details.title.trim()}</p>}
                <ul className="flex flex-col gap-2 text-sm">
                  {details.groups
                    .filter((g) => g.quantity > 0)
                    .map((g, i) => (
                      <li key={i} className="rounded-lg border bg-card px-3 py-2">
                        <span className="font-medium">{t('pageTurbines', { count: g.quantity, name: g.name ?? g.modelId })}</span>
                        {g.base && <span className="block text-xs text-muted-foreground">{t('pageBase', { name: g.base.name })}</span>}
                      </li>
                    ))}
                  {details.coating && (
                    <li className="rounded-lg border bg-card px-3 py-2">
                      <span className="font-medium">{t('pagePaint', { name: details.coating.name ?? details.coating.coatingId, area: f.area(details.coating.areaM2, 0) })}</span>
                      {details.coating.surfaceReductionC !== null && (
                        <span className="block text-xs text-muted-foreground">
                          {details.coating.testSite
                            ? t('pagePaintTestSite', { site: details.coating.testSite, reduction: f.tempDelta(details.coating.surfaceReductionC, 0) })
                            : t('pagePaintTest', { reduction: f.tempDelta(details.coating.surfaceReductionC, 0) })}
                        </span>
                      )}
                    </li>
                  )}
                  {fans.length > 0 && (
                    <li className="rounded-lg border bg-card px-3 py-2" data-testid="share-supply-fans">
                      <span className="font-medium">{t.n('pageSupplyFans', fans.length, { flow: f.flow(fanFlow) })}</span>
                      <span className="block text-xs text-muted-foreground">{t('pageSupplyFansHint', { walls: [...new Set(fans.map((fan) => fan.wall))].sort().join(', ') })}</span>
                    </li>
                  )}
                  {(onSite.reversed > 0 || onSite.suspended > 0) && (
                    <li className="rounded-lg border bg-card px-3 py-2" data-testid="share-installed-fans">
                      <span className="font-medium">{t('pageInstalledTitle')}</span>
                      <span className="block text-xs text-muted-foreground">
                        {[onSite.reversed > 0 && t.n('pageInstalledReversed', onSite.reversed), onSite.suspended > 0 && t.n('pageInstalledSuspended', onSite.suspended)].filter(Boolean).join(' ')}
                      </span>
                    </li>
                  )}
                  {louverArea > 0 && <li className="rounded-lg border bg-card px-3 py-2 font-medium">{t('pageLouvers', { area: f.area(louverArea) })}</li>}
                </ul>
                {details.note.trim() && <p className="text-sm leading-relaxed whitespace-pre-line">{details.note.trim()}</p>}
                {snapshot.proposal && (turbineCount > 0 || fans.length > 0) && (
                  <div className="flex flex-col gap-2">
                    <h3 className="text-sm font-semibold">{t('pagePlanTitle')}</h3>
                    <div className="relative h-64 rounded-xl border bg-card p-3 sm:h-80">
                      <div className="absolute inset-3">
                        <RoofPlan model={snapshot.model} proposal={snapshot.proposal} />
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t('pagePlanHint')}
                      {snapshot.model.existingVentilation.some((v) => isOnRoof(v) && (v.roofSpots?.length ?? 0) > 0) && ` ${t('pagePlanExisting')}`}
                    </p>
                  </div>
                )}
              </>
            )}
          </Section>

          {snapshot.phases && <PhasesSection phases={snapshot.phases} model={snapshot.model} today={today} prices={snapshot.pricesIncluded} money={money} />}

          <Section title={t('pageResultsTitle')} hint={t(both ? 'pageResultsHintAverage' : 'pageResultsHint')} testId="share-results">
            <div className="overflow-x-auto rounded-xl border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">{t('pageColScenario')}</TableHead>
                    <TableHead className="text-right">{t('pageColAch')}</TableHead>
                    <TableHead className="pr-4 text-right">{t('pageColIndoor')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {snapshot.scenarios.map((s) => {
                    const a = resultOf(snapshot.current, s.id)
                    const b = resultOf(snapshot.proposed, s.id)
                    return (
                      <TableRow key={s.id}>
                        <TableCell className="pl-4 whitespace-normal">
                          {s.id === design?.id ? t('pageDesignMark', { name: scenarioName(s) }) : scenarioName(s)}
                          <span className="block text-xs text-muted-foreground">{f.wind(s.windKmh)}</span>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {fromTo(f.num(a?.ach, 1), b ? f.num(b.ach, 1) : null)}
                          {b && <span className={cn('block text-xs', b.ach >= target ? 'text-success' : 'text-warning')}>{t(b.ach >= target ? 'pageBoxAchMeets' : 'pageBoxAchMisses', { target: f.num(target, 1) })}</span>}
                        </TableCell>
                        <TableCell className="pr-4 text-right tabular-nums">{fromTo(f.temp(a?.indoorTempC), b ? f.temp(b.indoorTempC) : null)}</TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          </Section>

          <Section title={t('pageRoofTitle')} hint={t('pageRoofHint')} testId="share-roof">
            <div className="overflow-x-auto rounded-xl border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">{t('pageColScenario')}</TableHead>
                    <TableHead className="text-right">{t('pageColRoof')}</TableHead>
                    <TableHead className="pr-4 text-right">{t('pageColRoofBelow')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {snapshot.scenarios.map((s) => {
                    const a = resultOf(snapshot.current, s.id)
                    const b = resultOf(snapshot.proposed, s.id)
                    return (
                      <TableRow key={s.id}>
                        <TableCell className="pl-4 whitespace-normal">{scenarioName(s)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fromTo(f.temp(a?.roof.outerSurfaceTempC, 0), b ? f.temp(b.roof.outerSurfaceTempC, 0) : null)}</TableCell>
                        <TableCell className="pr-4 text-right tabular-nums">{fromTo(f.temp(a?.roof.innerSurfaceTempC, 0), b ? f.temp(b.roof.innerSurfaceTempC, 0) : null)}</TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          </Section>

          {snapshot.options && snapshot.options.length > 1 && (
            <Section title={t('pageOptionsTitle')} hint={t('pageOptionsHint')} testId="share-options">
              <div className="overflow-x-auto rounded-xl border bg-card">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">{t('pageProposalTitle')}</TableHead>
                      <TableHead className="text-right">{t('pageColAch')}</TableHead>
                      <TableHead className="text-right">{t('pageColIndoor')}</TableHead>
                      <TableHead className={cn('text-right', !snapshot.pricesIncluded && 'pr-4')}>{t('pageColRoof')}</TableHead>
                      {snapshot.pricesIncluded && <TableHead className="pr-4 text-right">{t('pageOptionCost')}</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {today && (
                      <TableRow className="text-muted-foreground">
                        <TableCell className="pl-4 whitespace-normal">{t('pageOptionToday')}</TableCell>
                        <TableCell className="text-right tabular-nums">{f.num(today.ach, 1)}</TableCell>
                        <TableCell className="text-right tabular-nums">{f.temp(today.indoorTempC)}</TableCell>
                        <TableCell className={cn('text-right tabular-nums', !snapshot.pricesIncluded && 'pr-4')}>{f.temp(today.roof.outerSurfaceTempC, 0)}</TableCell>
                        {snapshot.pricesIncluded && <TableCell className="pr-4 text-right">—</TableCell>}
                      </TableRow>
                    )}
                    {snapshot.options.map((o) => (
                      <TableRow key={o.id}>
                        <TableCell className="pl-4 whitespace-normal">
                          <span className="font-medium">{optionTitle(o)}</span>
                          <span className="block text-xs text-muted-foreground">{[o.id === details?.id && t('pageOptionShown'), o.status === 'final' && t('pageOptionFinal')].filter(Boolean).join(' · ')}</span>
                        </TableCell>
                        <TableCell className={cn('text-right font-semibold tabular-nums', o.ach !== null && (o.meetsDesign ? 'text-success' : 'text-warning'))}>{f.num(o.ach, 1)}</TableCell>
                        <TableCell className="text-right tabular-nums">{f.temp(o.indoorTempC)}</TableCell>
                        <TableCell className={cn('text-right tabular-nums', !snapshot.pricesIncluded && 'pr-4')}>{f.temp(o.roofSurfaceTempC, 0)}</TableCell>
                        {snapshot.pricesIncluded && (
                          <TableCell className="pr-4 text-right tabular-nums">
                            {money(o.cost)}
                            {o.includesLabor && <span className="block text-xs text-muted-foreground">{t('pageCostLabor')}</span>}
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </Section>
          )}

          {snapshot.pricesIncluded && details && <Quote details={details} currency={snapshot.currency} money={money} />}

          {snapshot.files.includes(SHARE_FILES.report) && (
            <a
              href={`/api/v1/view/${token}/files/${SHARE_FILES.report}`}
              target="_blank"
              rel="noopener"
              className="flex items-center justify-center gap-2 self-start rounded-lg px-4 py-2.5 text-sm font-medium"
              style={{ background: accent, color: ink }}
              data-testid="share-download"
            >
              <FileDownIcon className="size-4" />
              {t('pageDownload')}
            </a>
          )}

          {snapshot.warnings.length > 0 && (
            <details className="rounded-xl border bg-card px-4 py-3 text-sm" data-testid="share-notes">
              <summary className="cursor-pointer font-medium">{t('pageNotesTitle')}</summary>
              <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-5 leading-snug text-muted-foreground">
                {snapshot.warnings.map((warning, i) => (
                  <li key={`${warning.key}-${i}`}>{say(warning)}</li>
                ))}
              </ul>
            </details>
          )}
        </main>

        <footer className="mx-auto max-w-4xl px-4 pb-10 text-xs leading-relaxed text-muted-foreground">
          {branding.reportFooter && <p>{branding.reportFooter}</p>}
          <p>{t('pageFooter', { app: snapshot.appVersion, engine: snapshot.engineVersion, date: formatDate(snapshot.generatedAt, locale) })}</p>
        </footer>
      </div>
    </TooltipProvider>
  )
}
