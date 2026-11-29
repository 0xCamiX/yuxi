// What the core recommends: the current situation and each alternative it
// simulated, with why that quantity, how it performs in every scenario, the
// inlet check and the cost. An alternative can be previewed in the viewport
// before it is adopted.

import { EyeIcon } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { EmptyState, KeyValue, LoadingState, Notice, Pill, Tip, type Tone } from '@yuxi/ui/components/fields'
import { useScenarioName } from '@yuxi/ui/features/simulation/labels'
import { useMessage, useT } from '@yuxi/ui/i18n'
import type { Alternative, InletCheck, Proposal, Recommendation, Scenario, ScenarioSummary } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { matchesAlternative } from './proposal-utils'

function SummaryTable({ rows, scenarios }: { rows: ScenarioSummary[]; scenarios: Scenario[] }) {
  const t = useT('proposal')
  const f = useUnits()
  const scenarioName = useScenarioName()
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('colScenario')}</TableHead>
          <TableHead className="text-right">{t('colAch')}</TableHead>
          <TableHead className="text-right">{t('colIndoor')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.scenarioId}>
            <TableCell className="whitespace-normal">
              {scenarioName(scenarios.find((s) => s.id === r.scenarioId) ?? { name: '', kind: r.kind })}
              <span className="block text-xs text-muted-foreground">{r.isDesign ? t('designWind', { wind: f.wind(r.windKmh) }) : f.wind(r.windKmh)}</span>
            </TableCell>
            <TableCell className={cn('text-right font-semibold tabular-nums', r.meetsTarget ? 'text-success' : 'text-warning')}>{f.num(r.ach, 1)}</TableCell>
            <TableCell className="text-right tabular-nums">{f.temp(r.indoorTempC)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

const INLET_TONE: Record<InletCheck['status'], Tone> = { sufficient: 'success', louvers_added: 'warning', restrictive: 'warning' }

/** The inlet check in words: orifices in series, so starved inlets waste the turbines. */
export function InletCheckNotice({ check }: { check: InletCheck }) {
  const t = useT('proposal')
  const f = useUnits()
  const title = { sufficient: t('inletSufficient'), louvers_added: t('inletLouversAdded', { area: f.area(check.louverAreaM2) }), restrictive: t('inletRestrictive') }[check.status]
  return (
    <Notice tone={INLET_TONE[check.status]} title={title}>
      {t('inletSummary', { inlet: f.area(check.inletAreaM2, 2), ratio: f.num(check.ratio, 1), throat: f.area(check.throatAreaM2, 2), pass: f.num(check.passThrough * 100, 0) })}
    </Notice>
  )
}

export function RecommendationPanel({ recommendation, loading, error, scenarios, proposal, currency, previewId, onPreview, onApply, onAddAsOption }: {
  recommendation: Recommendation | null
  loading: boolean
  error: unknown
  scenarios: Scenario[]
  /** Proposal in use, to mark the alternative it came from. */
  proposal: Proposal | null
  currency: string
  previewId: string | null
  onPreview: (id: string | null) => void
  onApply: (alternative: Alternative) => void
  /** Keeps the open proposal and adds the alternative as another draft; offered once there is a proposal. */
  onAddAsOption: ((alternative: Alternative) => void) | null
}) {
  const t = useT('proposal')
  const tc = useT('common')
  const f = useUnits()
  const say = useMessage()

  if (error) return <Notice tone="danger" title={t('recommendFailed')}>{say(error)}</Notice>
  if (!recommendation) return loading ? <LoadingState label={t('recommending')} /> : <EmptyState title={t('noRecommendationTitle')} description={t('noRecommendationText')} />

  return (
    <>
      {recommendation.notes.map((note, i) => (
        <Notice key={`${note.key}-${i}`} tone="warning">
          {say(note)}
        </Notice>
      ))}

      <section className="rounded-xl border bg-muted/40">
        <header className="px-3 pt-3">
          <h3 className="text-sm font-semibold">{t('currentTitle')}</h3>
          <p className="text-xs leading-snug text-muted-foreground">{t('currentHint')}</p>
        </header>
        <SummaryTable rows={recommendation.current} scenarios={scenarios} />
      </section>

      {recommendation.alternatives.length === 0 && <EmptyState title={t('noAlternativesTitle')} description={t('noAlternativesText')} />}

      {recommendation.alternatives.map((a) => {
        const inUse = matchesAlternative(proposal, a.proposal)
        const previewing = previewId === a.id
        return (
          <section key={a.id} data-testid="proposal-alternative" className={cn('flex flex-col gap-3 rounded-xl border bg-card p-3', inUse && 'border-primary/60 ring-1 ring-primary/40')}>
            <header className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">{t('alternativeTitle', { count: a.quantity, model: a.modelName })}</h3>
                <div className="flex flex-wrap gap-1">
                  <Pill tone={a.meetsDesign ? 'success' : 'danger'}>{a.meetsDesign ? t('meetsDesign') : t('fallsShort')}</Pill>
                  {a.meetsCalm && <Pill tone="success">{t('meetsCalm')}</Pill>}
                </div>
              </div>
              <p className="text-xs leading-snug text-muted-foreground">{say(a.reason)}</p>
            </header>
            <div className="-mx-3 border-y">
              <SummaryTable rows={a.results} scenarios={scenarios} />
            </div>
            <InletCheckNotice check={a.inlets} />
            <KeyValue
              items={[
                [t('baseForRoof'), a.baseName ?? t('noBase')],
                [t('equipmentCost'), a.cost === null ? tc('toBeDefined') : f.money(a.cost, currency)],
              ]}
            />
            {a.baseNote && <p className="text-xs leading-snug text-muted-foreground">{a.baseNote}</p>}
            {a.notices.map((notice, i) => (
              <Notice key={`${notice.key}-${i}`} tone="warning">
                {say(notice)}
              </Notice>
            ))}
            <div className="flex items-center justify-end gap-2">
              <Button size="sm" variant={previewing ? 'secondary' : 'ghost'} aria-pressed={previewing} onClick={() => onPreview(previewing ? null : a.id)}>
                <EyeIcon />
                {previewing ? t('previewStop') : t('preview')}
              </Button>
              {onAddAsOption && !inUse && (
                <Tip label={t('addAsOptionHint')}>
                  <Button size="sm" variant="outline" data-testid="proposal-add-option" onClick={() => onAddAsOption(a)}>
                    {t('addAsOption')}
                  </Button>
                </Tip>
              )}
              <Tip label={t('useThisHint')}>
                <Button size="sm" variant={inUse ? 'outline' : 'default'} disabled={inUse} data-testid="proposal-apply" onClick={() => onApply(a)}>
                  {inUse ? t('inUse') : t('useThis')}
                </Button>
              </Tip>
            </div>
          </section>
        )
      })}
    </>
  )
}
