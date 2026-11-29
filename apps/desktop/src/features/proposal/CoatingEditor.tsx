// Thermal paint of the proposal: which product, how much of the roof, and what
// the catalog says about it. Its effect on each roof comes from the simulation.

import { Field, FieldGrid, KeyValue, Notice, NumberField, SelectField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { BuildingModel, Catalog, RoofCoatingUse } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { roofArea } from '@/lib/proposals'
import { coatedArea, coatingOf } from './proposal-utils'

/** Radix selects cannot hold an empty value. */
const NONE = 'none'
const MIN_COVERAGE = 0.05

export function CoatingEditor({ coating, model, catalog, absorptance, currency, onChange }: {
  coating: RoofCoatingUse | null
  model: BuildingModel
  catalog: Catalog | null
  /** Share of the sun each coating leaves the roof absorbing, by coating id. */
  absorptance: Record<string, number>
  currency: string
  onChange: (coating: RoofCoatingUse | null) => void
}) {
  const t = useT('proposal')
  const tc = useT('common')
  const f = useUnits()
  const product = coatingOf(catalog, coating?.coatingId)
  // A withdrawn coating stays listed for the proposal that already uses it.
  const offered = (catalog?.coatings ?? []).filter((c) => c.active || c.id === coating?.coatingId)
  const options = [{ value: NONE, label: t('coatingNone') }, ...offered.map((c) => ({ value: c.id, label: c.name }))]
  const area = coating ? coatedArea(model, coating) : 0
  const absorbed = coating ? absorptance[coating.coatingId] : undefined

  return (
    <div className="flex flex-col gap-3" data-testid="proposal-coating">
      <FieldGrid>
        <Field label={t('coatingProduct')}>
          <SelectField
            value={coating?.coatingId ?? NONE}
            options={options}
            onChange={(id) => onChange(id === NONE ? null : { coatingId: id, coverage: coating?.coverage ?? 1 })}
            data-testid="proposal-coating-product"
          />
        </Field>
        <Field label={t('coatingCoverage')}>
          <NumberField
            value={(coating?.coverage ?? 1) * 100}
            min={MIN_COVERAGE * 100}
            max={100}
            decimals={0}
            step={5}
            unit="%"
            disabled={!coating}
            onChange={(v) => coating && v !== null && onChange({ ...coating, coverage: Math.min(Math.max(v / 100, MIN_COVERAGE), 1) })}
          />
        </Field>
      </FieldGrid>
      {coating && !product && <Notice tone="danger">{t('coatingGone')}</Notice>}
      {coating && product && (
        <>
          <KeyValue
            items={[
              [t('coatingArea'), t('coatingAreaValue', { area: f.area(area, 0), total: f.area(roofArea(model), 0) })],
              [
                t('coatingClaim'),
                product.testSite.trim()
                  ? t('coatingClaimSite', { reduction: f.tempDelta(product.surfaceReductionC), site: product.testSite.trim() })
                  : t('coatingClaimValue', { reduction: f.tempDelta(product.surfaceReductionC) }),
              ],
              ...(absorbed !== undefined ? [[t('coatingAbsorbs'), t('coatingAbsorbsValue', { percent: f.num(absorbed * 100, 0) })] as [string, string]] : []),
              [t('coatingCost'), product.pricePerM2 === null ? tc('toBeDefined') : f.money(product.pricePerM2 * area, currency)],
            ]}
          />
          <p className="text-xs leading-snug text-muted-foreground">{t('coatingNote')}</p>
        </>
      )}
    </div>
  )
}
