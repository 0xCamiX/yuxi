// The proposal in use: title and note, turbine groups, how it performs with
// this layout, the inlet louvers it adds and what the equipment costs.

import { PlusIcon } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Field, Section, Spinner, TextAreaField, TextField } from '@/components/fields'
import { useScenarioName } from '@/features/simulation/labels'
import { resultFor } from '@/features/simulation/useSimulation'
import { useWorkspaceNav } from '@/features/workspace/navigation'
import { useT } from '@/i18n'
import type { BuildingModel, Catalog, Proposal, Scenario, Simulation, TurbineGroup } from '@/lib/types'
import { useUnits } from '@/lib/units'
import { GroupEditor } from './GroupEditor'
import { LouversEditor } from './LouversEditor'
import { composedTitle, proposalCost } from './proposal-utils'

export function ProposalEditor({ proposal, model, catalog, currency, scenarios, simulation, simulating, selectedGroup, onSelectGroup, onChange, onRedistribute, onAddGroup, onAddLouver, onRemove, onOpenPlan }: {
  proposal: Proposal
  model: BuildingModel
  catalog: Catalog | null
  currency: string
  scenarios: Scenario[]
  /** Last simulation of the saved proposal. */
  simulation: Simulation | null
  simulating: boolean
  selectedGroup: number
  onSelectGroup: (index: number) => void
  onChange: (mutate: (proposal: Proposal) => void) => void
  onRedistribute: (index: number, changes?: Partial<TurbineGroup>) => void
  onAddGroup: () => void
  onAddLouver: () => void
  onRemove: () => void
  onOpenPlan: () => void
}) {
  const t = useT('proposal')
  const tc = useT('common')
  const f = useUnits()
  const scenarioName = useScenarioName()
  const goTo = useWorkspaceNav((s) => s.goTo)
  const cost = proposalCost(proposal, catalog, model, t('costBase'))
  const money = (v: number | null) => (v === null ? tc('toBeDefined') : f.money(v, currency))
  const target = simulation?.targetAch ?? 0

  return (
    <>
      <Section
        title={t('editorTitle')}
        description={t('editorHint')}
        actions={
          <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" data-testid="proposal-remove" onClick={onRemove}>
            {tc('remove')}
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label={t('titleLabel')} hint={t('titleHint')}>
            <TextField value={proposal.title} placeholder={composedTitle(proposal, catalog)} maxLength={120} onChange={(v) => onChange((p) => (p.title = v))} />
          </Field>
          <Field label={t('noteLabel')} hint={t('noteHint')}>
            <TextAreaField value={proposal.note} rows={2} onChange={(v) => onChange((p) => (p.note = v))} />
          </Field>
        </div>
      </Section>

      <Section title={t('groupsTitle')} description={t('groupsHint')}>
        <div className="flex flex-col gap-3">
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
        {simulation?.proposed ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">{t('colScenario')}</TableHead>
                <TableHead className="text-right">{t('colAch')}</TableHead>
                <TableHead className="pr-4 text-right">{t('colIndoor')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {scenarios.map((s) => {
                const r = resultFor(simulation.proposed, s.id)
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
                    <TableCell className="pr-4 text-right tabular-nums">{f.temp(r?.indoorTempC)}</TableCell>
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
                  <span className="block text-xs text-muted-foreground">{t('costUnit', { price: money(row.unitPrice) })}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{f.num(row.quantity, 0)}</TableCell>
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
