// Every proposal of the project side by side: what each one includes, how it
// performs in the design scenario and what it costs. From here one is opened
// to edit, duplicated, removed or marked as the final one for the client.

import { cn } from 'cn'
import { CheckIcon, CopyIcon, LayersIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { EmptyState, IconButton, KeyValue, LoadingState, Notice, Pill, Tip } from '@yuxi/ui/components/fields'
import { useMessage, useT } from '@yuxi/ui/i18n'
import type { BuildingModel, Catalog, Proposal, ProposalComparison, ProposalsComparison, ScenarioSummary } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { installedFanUnits } from '@yuxi/ui/lib/installed-fans'
import { firstPhaseOf, hasMeasures, turbineCount } from '@/lib/proposals'
import { coatedArea, proposalTitle } from './proposal-utils'

function designOf(results: ScenarioSummary[] | undefined, designScenarioId: string | null | undefined): ScenarioSummary | null {
  return results?.find((r) => r.scenarioId === designScenarioId) ?? results?.find((r) => r.isDesign) ?? null
}

export function ProposalOptions({ proposals, activeId, model, catalog, currency, comparison, loading, error, onOpen, onFinal, onDuplicate, onSplit, onRemove }: {
  /** The draft on screen: what is listed, even before the core has simulated it. */
  proposals: Proposal[]
  activeId: string | null
  model: BuildingModel
  catalog: Catalog | null
  currency: string
  /** Simulation of the saved proposals; a proposal just created has no row yet. */
  comparison: ProposalsComparison | null
  loading: boolean
  error: unknown
  onOpen: (id: string) => void
  onFinal: (id: string, final: boolean) => void
  onDuplicate: (id: string) => void
  /** Splits a complete proposal in two phases. */
  onSplit: (id: string) => void
  onRemove: (id: string) => void
}) {
  const t = useT('proposal')
  const tc = useT('common')
  const f = useUnits()
  const say = useMessage()
  const today = designOf(comparison?.current, comparison?.designScenarioId)

  const figures = (design: ScenarioSummary | null, roofC: number | null | undefined, target: number): [string, React.ReactNode][] => [
    [t('optionAch'), design ? <span className={cn('font-semibold', design.ach >= target ? 'text-success' : 'text-warning')}>{t('optionAchValue', { ach: f.num(design.ach, 1) })}</span> : tc('emptyValue')],
    [t('optionIndoor'), design ? f.temp(design.indoorTempC) : tc('emptyValue')],
    [t('optionRoof'), roofC !== null && roofC !== undefined ? f.temp(roofC) : tc('emptyValue')],
  ]
  const contents = (p: Proposal) => {
    const supplyFlow = p.supplyFans.reduce((sum, fan) => sum + fan.flowM3h, 0)
    const onSite = installedFanUnits(model, p.installedFans)
    const parts = [
      turbineCount(p) > 0 && t.n('optionTurbines', turbineCount(p)),
      p.supplyFans.length > 0 && t.n('optionSupplyFans', p.supplyFans.length, { flow: f.flow(supplyFlow) }),
      p.roofCoating && t('optionPaint', { area: f.area(coatedArea(model, p.roofCoating), 0) }),
      onSite.reversed > 0 && t.n('optionReversed', onSite.reversed),
      onSite.suspended > 0 && t.n('optionSuspended', onSite.suspended),
    ].filter(Boolean)
    return parts.length > 0 ? parts.join(' + ') : t('optionNothing')
  }

  return (
    <div className="flex flex-col gap-3" data-testid="proposal-options">
      <header className="flex flex-col gap-0.5">
        <h3 className="text-sm font-semibold">{t('optionsTitle')}</h3>
        <p className="text-xs leading-snug text-muted-foreground">{t('optionsText')}</p>
      </header>
      {error ? <Notice tone="danger" title={t('optionsFailed')}>{say(error)}</Notice> : null}
      {proposals.length === 0 && <EmptyState title={t('noProposalTitle')} description={t('optionsEmpty')} />}
      {proposals.length > 0 && !comparison && loading && <LoadingState label={t('optionsLoading')} />}

      {comparison && proposals.length > 0 && (
        <section className="rounded-xl border bg-muted/40 p-3">
          <h4 className="pb-1.5 text-sm font-semibold">{t('optionToday')}</h4>
          <KeyValue items={figures(today, comparison.currentRoofSurfaceTempC, comparison.targetAch)} />
        </section>
      )}

      {proposals.map((p) => {
        const row: ProposalComparison | undefined = comparison?.proposals.find((x) => x.id === p.id)
        const open = p.id === activeId
        const final = p.status === 'final'
        const first = firstPhaseOf(proposals, p)
        const firstRow = first ? comparison?.proposals.find((x) => x.id === first.id) : undefined
        // What phase 2 costs on top of phase 1: the complete proposal less what phase 1 already installed.
        const adds = row && firstRow && row.cost !== null && firstRow.cost !== null ? row.cost - firstRow.cost : null
        return (
          <section key={p.id} data-testid={`proposal-option-${p.id}`} className={cn('flex flex-col gap-2.5 rounded-xl border bg-card p-3', open && 'border-primary/60 ring-1 ring-primary/40')}>
            <header className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="min-w-0 text-sm font-semibold">
                <span className="text-muted-foreground">{p.id} · </span>
                {proposalTitle(p, catalog, t('untitled', { id: p.id }), (count) => t.n('titleSupplyFans', count))}
              </h4>
              <div className="flex flex-wrap gap-1">
                {p.phase && <Pill tone="accent">{t('phaseFirst', { share: Math.round(p.phase.share * 100), of: p.phase.of })}</Pill>}
                {first && <Pill tone="accent" title={t('phaseSecondOf', { first: first.id })}>{t('phaseSecond')}</Pill>}
                <Pill tone={final ? 'success' : 'neutral'}>{final ? t('statusFinal') : t('statusDraft')}</Pill>
                {open && <Pill tone="accent">{t('optionOpened')}</Pill>}
              </div>
            </header>
            {row?.error ? (
              <Notice tone="danger">{say(row.error)}</Notice>
            ) : (
              <KeyValue
                items={[
                  [t('optionContents'), contents(p)],
                  ...(row && comparison ? figures(designOf(row.results, comparison.designScenarioId), row.roofSurfaceTempC, comparison.targetAch) : [[t('optionAch'), loading ? t('optionPending') : tc('emptyValue')] as [string, string]]),
                  [t(p.includesLabor ? 'optionCostLabor' : 'optionCost'), row ? (row.cost === null ? tc('toBeDefined') : f.money(row.cost, currency)) : tc('emptyValue')],
                  ...(first && adds !== null ? [[t('phaseAdds'), f.money(adds, currency)] as [string, string]] : []),
                ]}
              />
            )}
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {!p.phase && hasMeasures(p) && (
                <Tip label={t('phaseSplitHint')}>
                  <Button size="sm" variant="ghost" className="mr-auto" data-testid={`proposal-option-split-${p.id}`} onClick={() => onSplit(p.id)}>
                    <LayersIcon />
                    {t('phaseSplit')}
                  </Button>
                </Tip>
              )}
              <IconButton icon={CopyIcon} label={t('optionDuplicate')} onClick={() => onDuplicate(p.id)} />
              <IconButton icon={Trash2Icon} label={t('optionRemove')} className="text-destructive hover:text-destructive" onClick={() => onRemove(p.id)} />
              <Tip label={t('finalHint')}>
                <Button size="sm" variant="ghost" data-testid={`proposal-option-final-${p.id}`} onClick={() => onFinal(p.id, !final)}>
                  {!final && <CheckIcon />}
                  {final ? t('optionUnmarkFinal') : t('optionMarkFinal')}
                </Button>
              </Tip>
              <Button size="sm" variant={open ? 'outline' : 'default'} disabled={open} data-testid={`proposal-option-open-${p.id}`} onClick={() => onOpen(p.id)}>
                {open ? t('optionOpened') : t('optionOpen')}
              </Button>
            </div>
          </section>
        )
      })}
    </div>
  )
}
