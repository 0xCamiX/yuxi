// The open proposal: title, note and whether it is the final one, its turbine
// groups, the thermal paint, how it performs, the inlet louvers and the supply
// fans it adds and what it all costs.

import { PlusIcon } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { Field, Pill, Section, Spinner, SwitchField, TextAreaField, TextField } from '@yuxi/ui/components/fields'
import { useScenarioName } from '@yuxi/ui/features/simulation/labels'
import { useT } from '@yuxi/ui/i18n'
import type { BuildingModel, Catalog, FanSpec, Proposal, Scenario, Simulation, SupplySizing, TurbineGroup } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { resultFor } from '@/features/simulation/useSimulation'
import { useWorkspaceNav } from '@/features/workspace/navigation'
import { CoatingEditor } from './CoatingEditor'
import { GroupEditor } from './GroupEditor'
import { LouversEditor } from './LouversEditor'
import { composedTitle, proposalCost } from './proposal-utils'
import { SupplyFansEditor } from './SupplyFansEditor'

export function ProposalEditor({ proposal, model, catalog, coatingAbsorptance, currency, scenarios, targetAch, simulation, simulating, selectedGroup, onSelectGroup, onChange, onFinal, onRedistribute, onAddUnit, keepManual, onKeepManual, onAddGroup, onAddLouver, onAddSupplyFan, onCompensate, onRemove, onOpenPlan }: {
  proposal: Proposal
  model: BuildingModel
  catalog: Catalog | null
  /** Share of the sun each coating leaves the roof absorbing, by coating id. */
  coatingAbsorptance: Record<string, number>
  currency: string
  scenarios: Scenario[]
  /** Air changes per hour the project aims for. */
  targetAch: number
  /** Last simulation of the saved proposal. */
  simulation: Simulation | null
  simulating: boolean
  selectedGroup: number
  onSelectGroup: (index: number) => void
  onChange: (mutate: (proposal: Proposal) => void) => void
  /** Marks this proposal as the final one, or back as a draft. */
  onFinal: (final: boolean) => void
  onRedistribute: (index: number, changes?: Partial<TurbineGroup>) => void
  onAddUnit: (index: number) => void
  keepManual: boolean
  onKeepManual: (keep: boolean) => void
  onAddGroup: () => void
  onAddLouver: () => void
  onAddSupplyFan: () => void
  /** Sizes the supply fans of `fan` for the target and puts them in the proposal. */
  onCompensate: (fan: FanSpec) => Promise<SupplySizing | undefined>
  onRemove: () => void
  onOpenPlan: () => void
}) {
  const t = useT('proposal')
  const tc = useT('common')
  const f = useUnits()
  const scenarioName = useScenarioName()
  const goTo = useWorkspaceNav((s) => s.goTo)
  const cost = proposalCost(proposal, catalog, model, t('costBase'), (flow) => t('supplyFanCost', { flow: f.flow(flow) }))
  const fansTitle = (count: number) => t.n('titleSupplyFans', count)
  const money = (v: number | null) => (v === null ? tc('toBeDefined') : f.money(v, currency))
  const target = simulation?.targetAch ?? 0
  // The stored simulation may still be the one of another proposal while this one is being saved.
  const proposed = simulation?.proposalId === proposal.id ? simulation.proposed : null
  const final = proposal.status === 'final'

  return (
    <>
      <Section
        title={
          <>
            {t('editorTitle')} {proposal.id}
            <Pill tone={final ? 'success' : 'neutral'}>{final ? t('statusFinal') : t('statusDraft')}</Pill>
          </>
        }
        description={t('editorHint')}
        actions={
          <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" data-testid="proposal-remove" onClick={onRemove}>
            {tc('remove')}
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label={t('titleLabel')} hint={t('titleHint')}>
            <TextField value={proposal.title} placeholder={composedTitle(proposal, catalog, fansTitle)} maxLength={120} onChange={(v) => onChange((p) => (p.title = v))} />
          </Field>
          <Field label={t('noteLabel')} hint={t('noteHint')}>
            <TextAreaField value={proposal.note} rows={2} onChange={(v) => onChange((p) => (p.note = v))} />
          </Field>
          <SwitchField checked={final} label={t('finalLabel')} description={t('finalHint')} onChange={onFinal} />
        </div>
      </Section>

      <Section title={t('groupsTitle')} description={t('groupsHint')}>
        <div className="flex flex-col gap-3">
          {proposal.groups.length === 0 && <p className="text-sm text-muted-foreground">{t('groupsEmpty')}</p>}
          {proposal.groups.map((group, i) => (
            <GroupEditor
              key={i}
              group={group}
              index={i}
              count={proposal.groups.length}
              model={model}
              catalog={catalog}
              selected={i === selectedGroup}
              onSelect={() => onSelectGroup(i)}
              onChange={(mutate) =>
                onChange((p) => {
                  if (p.groups[i]) mutate(p.groups[i])
                })
              }
              onRedistribute={(changes) => onRedistribute(i, changes)}
              onAddUnit={() => onAddUnit(i)}
              keepManual={keepManual}
              onKeepManual={onKeepManual}
              onRemove={() => onChange((p) => void p.groups.splice(i, 1))}
              onOpenPlan={onOpenPlan}
            />
          ))}
          <Button variant="outline" size="sm" className="self-start" data-testid="proposal-add-group" onClick={onAddGroup}>
            <PlusIcon />
            {t('addGroup')}
          </Button>
        </div>
      </Section>

      <Section title={t('coatingTitle')} description={t('coatingHint')} collapsible defaultOpen>
        <CoatingEditor coating={proposal.roofCoating} model={model} catalog={catalog} absorptance={coatingAbsorptance} currency={currency} onChange={(next) => onChange((p) => (p.roofCoating = next))} />
      </Section>

      <Section
        title={
          <>
            {t('layoutResultsTitle')}
            {simulating && <Spinner className="size-3.5 text-muted-foreground" />}
          </>
        }
        description={t('layoutResultsHint')}
        actions={
          <Button size="sm" variant="outline" onClick={() => goTo('simulation')}>
            {t('seeBeforeAfter')}
          </Button>
        }
        flush
      >
        {proposed ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">{t('colScenario')}</TableHead>
                <TableHead className="text-right">{t('colAch')}</TableHead>
                <TableHead className={cn('text-right', !proposal.roofCoating && 'pr-4')}>{t('colIndoor')}</TableHead>
                {proposal.roofCoating && <TableHead className="pr-4 text-right">{t('colRoof')}</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {scenarios.map((s) => {
                const r = resultFor(proposed, s.id)
                const today = resultFor(simulation?.current, s.id)
                return (
                  <TableRow key={s.id}>
                    <TableCell className="pl-4 whitespace-normal">
                      {scenarioName(s)}
                      {s.isDesign && <span className="block text-xs text-muted-foreground">{t('designScenario')}</span>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <span className={cn('font-semibold', r && (r.ach >= target ? 'text-success' : 'text-warning'))}>{f.num(r?.ach, 1)}</span>
                      <span className="block text-xs text-muted-foreground">{f.flow(r?.freshAirM3h)}</span>
                    </TableCell>
                    <TableCell className={cn('text-right tabular-nums', !proposal.roofCoating && 'pr-4')}>{f.temp(r?.indoorTempC)}</TableCell>
                    {proposal.roofCoating && (
                      <TableCell className="pr-4 text-right tabular-nums">
                        {f.temp(r?.roof.outerSurfaceTempC)}
                        {today && <span className="block text-xs text-muted-foreground">{f.temp(today.roof.outerSurfaceTempC)}</span>}
                      </TableCell>
                    )}
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        ) : (
          <p className="px-4 pb-4 text-sm text-muted-foreground">{simulating ? t('layoutResultsPending') : t('layoutResultsEmpty')}</p>
        )}
      </Section>

      <Section title={t('louversTitle')} description={t('louversHint')} collapsible defaultOpen={proposal.inletLouvers.length > 0}>
        <LouversEditor
          louvers={proposal.inletLouvers}
          model={model}
          onChange={(mutate) => onChange((p) => mutate(p.inletLouvers))}
          onAdd={onAddLouver}
        />
      </Section>

      <Section title={t('supplyTitle')} description={t('supplyHint')} collapsible defaultOpen={proposal.supplyFans.length > 0 || proposal.groups.length === 0}>
        <SupplyFansEditor
          fans={proposal.supplyFans}
          model={model}
          catalog={catalog}
          targetAch={targetAch}
          currency={currency}
          onChange={(mutate) => onChange((p) => mutate(p.supplyFans))}
          onAdd={onAddSupplyFan}
          onCompensate={onCompensate}
        />
      </Section>

      <Section title={t('costTitle')} description={t('costHint')} flush>
        <Table data-testid="proposal-cost">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">{t('costItem')}</TableHead>
              <TableHead className="text-right">{tc('quantity')}</TableHead>
              <TableHead className="pr-4 text-right">{t('costSubtotal')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {cost.rows.map((row, i) => (
              <TableRow key={i}>
                <TableCell className="pl-4 whitespace-normal">
                  {row.name}
                  <span className="block text-xs text-muted-foreground">{t(row.perArea ? 'costUnitArea' : 'costUnit', { price: money(row.unitPrice) })}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{row.perArea ? f.area(row.quantity, 0) : f.num(row.quantity, 0)}</TableCell>
                <TableCell className="pr-4 text-right tabular-nums">{money(row.subtotal)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="pl-4" colSpan={2}>
                {tc('total')}
              </TableCell>
              <TableCell className="pr-4 text-right tabular-nums">{money(cost.total)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </Section>
    </>
  )
}
