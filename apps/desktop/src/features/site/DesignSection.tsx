// What the ventilation must achieve and what heats the building from inside.
// The rarely changed groups (people and lighting, AI budget) stay folded with
// their current values in the heading.

import { Field, FieldGrid, NumberField, QuantityField, Section, SelectField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { hasRole } from '@yuxi/ui/lib/format'
import { useUnits } from '@yuxi/ui/lib/units'
import { useSession } from '@/stores/session'
import type { SectionProps } from './section-props'

export function DesignSection({ project, change }: SectionProps) {
  const t = useT('site')
  const tc = useT('common')
  const te = useT('enums')
  const f = useUnits()
  const ranges = useSession((s) => s.lists?.achRanges) ?? []
  const range = ranges.find((r) => r.use === project.use)
  const target = project.parameters.targetAch
  const outside = !!range && (target < range.min || target > range.max)

  return (
    <Section title={t('designSection')}>
      <FieldGrid columns={2}>
        <Field label={t('use')}>
          <SelectField
            value={project.use}
            options={ranges.map((r) => ({ value: r.use, label: te.dyn(`use.${r.use}`) }))}
            onChange={(use) =>
              change((p) => {
                // The target follows the use until someone sets it by hand.
                const previous = ranges.find((r) => r.use === p.use)
                const next = ranges.find((r) => r.use === use)
                if (next && (!previous || p.parameters.targetAch === previous.suggested)) p.parameters.targetAch = next.suggested
                p.use = use
              })
            }
          />
        </Field>
        <Field
          label={t('targetAch')}
          hint={range ? `${t('targetAchHint', { use: te.dyn(`use.${range.use}`), min: f.num(range.min), max: f.num(range.max) })}${outside ? ` ${t('targetAchOutside')}` : ''}` : undefined}
        >
          <NumberField value={target} min={0.5} max={60} decimals={1} unit={tc('perHour')} onChange={(v) => v !== null && change((p) => void (p.parameters.targetAch = v))} />
        </Field>
        <Field label={t('maxIndoorTemp')} hint={t('maxIndoorTempHint')}>
          <QuantityField quantity="temp" value={project.parameters.maxIndoorTempC} optional min={10} max={45} decimals={1} onChange={(v) => change((p) => void (p.parameters.maxIndoorTempC = v))} />
        </Field>
        <FieldGrid columns={2}>
          <Field label={t('hoursPerDay')} hint={t('operationHint')}>
            <NumberField value={project.parameters.operation.hoursPerDay} min={0} max={24} decimals={1} onChange={(v) => v !== null && change((p) => void (p.parameters.operation.hoursPerDay = v))} />
          </Field>
          <Field label={t('daysPerWeek')}>
            <NumberField value={project.parameters.operation.daysPerWeek} min={0} max={7} decimals={1} onChange={(v) => v !== null && change((p) => void (p.parameters.operation.daysPerWeek = v))} />
          </Field>
        </FieldGrid>
      </FieldGrid>
    </Section>
  )
}

export function LoadsSection({ project, change }: SectionProps) {
  const t = useT('site')
  const f = useUnits()
  const loads = project.parameters.loads
  return (
    <Section collapsible defaultOpen={false} title={t('loadsSection')} description={t('loadsSummary', { people: f.num(loads.people), heat: f.num(loads.heatPerPersonW), lighting: f.num(loads.lightingWM2, 1) })}>
      <div className="flex flex-col gap-3">
        <FieldGrid columns={3}>
          <Field label={t('people')}>
            <NumberField value={loads.people} min={0} max={5000} decimals={0} onChange={(v) => change((p) => void (p.parameters.loads.people = Math.round(v ?? 0)))} />
          </Field>
          <Field label={t('heatPerPerson')} hint={t('heatPerPersonHint')}>
            <NumberField value={loads.heatPerPersonW} min={40} max={400} decimals={0} step={5} unit={t('unitWatts')} onChange={(v) => v !== null && change((p) => void (p.parameters.loads.heatPerPersonW = v))} />
          </Field>
          <Field label={t('lighting')} hint={t('lightingHint')}>
            <NumberField value={loads.lightingWM2} min={0} max={60} decimals={1} unit={t('unitWattsPerM2')} onChange={(v) => v !== null && change((p) => void (p.parameters.loads.lightingWM2 = v))} />
          </Field>
        </FieldGrid>
        <p className="text-xs text-muted-foreground">{t('loadsNote')}</p>
      </div>
    </Section>
  )
}

export function BudgetSection({ project, change, spentUsd }: SectionProps & { spentUsd: number }) {
  const t = useT('site')
  const tc = useT('common')
  const te = useT('enums')
  const f = useUnits()
  const isAdmin = useSession((s) => hasRole(s.info?.session?.role, 'admin'))
  return (
    <Section collapsible defaultOpen={false} title={t('budgetSection')} description={t('budgetSummary', { spent: f.money(spentUsd, 'USD'), budget: f.money(project.aiBudgetUsd, 'USD') })}>
      <FieldGrid columns={2}>
        <Field label={t('budget')} hint={isAdmin ? t('budgetNote') : `${t('budgetNote')} ${tc('readOnlyForRole', { role: te.dyn('roleArticle.admin') })}`}>
          <NumberField value={project.aiBudgetUsd} min={0.1} max={500} decimals={2} step={1} unit={t('unitUsd')} disabled={!isAdmin} onChange={(v) => v !== null && change((p) => void (p.aiBudgetUsd = v))} />
        </Field>
      </FieldGrid>
    </Section>
  )
}
