// One group of identical turbines: model, quantity, neck, base and how the
// units are spread over the roof. Changing model, quantity or strategy asks
// the core for new positions; dragging on the roof plan makes it manual, and
// then the units stay put unless the advisor turns that off.

import { AlignHorizontalSpaceAroundIcon, PlusIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@yuxi/ui/components/ui/button'
import { Field, FieldGrid, IconButton, Notice, NumberField, QuantityField, SelectField, SwitchField, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { alignInRows, rowAxis } from '@yuxi/ui/lib/align'
import type { BuildingModel, Catalog, LayoutStrategy, TurbineGroup } from '@yuxi/ui/lib/types'
import { useWorkspaceNav } from '@/features/workspace/navigation'
import { automaticBase, MAX_TURBINES, throatOf } from './proposal-utils'

const STRATEGIES: LayoutStrategy[] = ['ridge', 'uniform', 'heat_sources', 'away_from_inlets', 'manual']
/** Select value for "let the core pick the base"; base ids never look like this. */
const AUTO_BASE = '__auto__'

export function GroupEditor({ group, index, count, model, catalog, selected, onSelect, onChange, onRedistribute, onAddUnit, keepManual, onKeepManual, onRemove, onOpenPlan }: {
  group: TurbineGroup
  index: number
  /** Groups in the proposal: the last one cannot be removed here. */
  count: number
  model: BuildingModel
  catalog: Catalog | null
  selected: boolean
  onSelect: () => void
  onChange: (mutate: (group: TurbineGroup) => void) => void
  /** Applies the changes and lays the units out again with the group's strategy. */
  onRedistribute: (changes?: Partial<TurbineGroup>) => void
  /** Adds one unit in a free spot, leaving the others where they are. */
  onAddUnit: () => void
  /** Whether a layout made by hand survives a change of quantity or model. */
  keepManual: boolean
  onKeepManual: (keep: boolean) => void
  onRemove: () => void
  onOpenPlan: () => void
}) {
  const t = useT('proposal')
  const te = useT('enums')
  const goTo = useWorkspaceNav((s) => s.goTo)
  const material = model.roof.material
  const auto = automaticBase(catalog, material, throatOf(catalog, group.modelId))
  const turbines = (catalog?.turbines ?? []).filter((x) => x.active || x.id === group.modelId)
  const bases = (catalog?.bases ?? []).filter((b) => (b.active && b.roofMaterials.includes(material)) || b.id === group.baseId)
  const noPlacedHeat = group.strategy === 'heat_sources' && !model.heatSources.some((h) => h.xM !== null && h.yM !== null)

  return (
    <div
      data-testid="proposal-group"
      data-selected={selected || undefined}
      className={cn('flex flex-col gap-3 rounded-lg border p-3 transition-colors', selected && count > 1 && 'border-primary/60 bg-primary/5')}
      onPointerDownCapture={onSelect}
      onFocusCapture={onSelect}
    >
      <div className="flex items-end gap-2">
        <Field label={count > 1 ? t('groupModelN', { number: index + 1 }) : t('groupModel')} className="flex-1">
          <SelectField value={turbines.some((x) => x.id === group.modelId) ? group.modelId : null} placeholder={group.modelId} options={turbines.map((x) => ({ value: x.id, label: x.name }))} onChange={(modelId) => onRedistribute({ modelId })} />
        </Field>
        {count > 1 && <IconButton icon={Trash2Icon} label={t('removeGroup')} className="mb-0.5" onClick={onRemove} />}
      </div>
      <FieldGrid columns={2}>
        <Field label={t('groupQuantity')}>
          <NumberField value={group.quantity} min={1} max={MAX_TURBINES} decimals={0} onChange={(v) => v !== null && onRedistribute({ quantity: Math.round(v) })} />
        </Field>
        <Field label={t('groupNeck')}>
          <QuantityField quantity="length" value={group.neckHeightM} min={0.1} max={3} decimals={2} onChange={(v) => v !== null && onChange((g) => (g.neckHeightM = v))} />
        </Field>
      </FieldGrid>
      <Field label={t('groupBase')} hint={group.baseId ? undefined : t('groupBaseHint')}>
        <SelectField
          value={group.baseId ?? AUTO_BASE}
          options={[{ value: AUTO_BASE, label: auto ? t('baseAutomatic', { name: auto.name }) : t('baseAutomaticNone') }, ...bases.map((b) => ({ value: b.id, label: b.name }))]}
          onChange={(id) => onChange((g) => (g.baseId = id === AUTO_BASE ? null : id))}
        />
      </Field>
      <div className="flex items-start gap-2">
        <Field label={t('groupStrategy')} hint={te.dyn(`strategyHint.${group.strategy}`)} className="flex-1">
          <SelectField
            value={group.strategy}
            options={STRATEGIES.map((s) => ({ value: s, label: te.dyn(`strategy.${s}`) }))}
            onChange={(strategy) => {
              if (strategy !== 'manual') return onRedistribute({ strategy })
              onChange((g) => (g.strategy = 'manual'))
              onOpenPlan()
            }}
          />
        </Field>
        <Tip label={group.strategy === 'manual' ? t('redistributeManualHint') : t('redistributeHint')} keys={selected ? 'r' : undefined}>
          <Button variant="outline" className="mt-5.5" data-testid="proposal-redistribute" onClick={() => onRedistribute()}>
            <RefreshCwIcon />
            {t('redistribute')}
          </Button>
        </Tip>
      </div>
      {group.strategy === 'manual' && <SwitchField checked={keepManual} onChange={onKeepManual} label={t('keepManual')} description={keepManual ? t('keepManualOn') : t('keepManualOff')} />}
      {group.strategy === 'manual' && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Tip label={t('addUnitHint', { model: turbines.find((x) => x.id === group.modelId)?.name ?? group.modelId })}>
            <Button variant="outline" size="sm" data-testid="proposal-add-unit" disabled={group.positions.length >= MAX_TURBINES} onClick={onAddUnit}>
              <PlusIcon />
              {t('addUnit')}
            </Button>
          </Tip>
          <Tip label={t('alignRowsHint')}>
            <Button variant="outline" size="sm" data-testid="proposal-align-rows" disabled={group.positions.length < 2} onClick={() => onChange((g) => (g.positions = alignInRows(g.positions, rowAxis(model))))}>
              <AlignHorizontalSpaceAroundIcon />
              {t('alignRows')}
            </Button>
          </Tip>
          <Button variant="link" size="sm" className="px-0" onClick={onOpenPlan}>
            {t('openPlan')}
          </Button>
        </div>
      )}
      {noPlacedHeat && (
        <Notice
          tone="warning"
          action={
            <Button size="sm" variant="outline" onClick={() => goTo('model')}>
              {t('goToModel')}
            </Button>
          }
        >
          {t('heatSourcesMissing')}
        </Notice>
      )}
    </div>
  )
}
