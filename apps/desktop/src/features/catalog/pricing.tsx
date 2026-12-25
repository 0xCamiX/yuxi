// What a catalog product costs: its price and, apart, the labour of installing
// it. A proposal adds the labour only when it is quoted with it.

import { CheckboxField, Field, NumberField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { useUnits } from '@yuxi/ui/lib/units'

export function LaborFields({ included, price, perArea, currency, disabled, onChange }: {
  included: boolean
  price: number | null
  /** Quoted per square metre, as the paint is, and not per unit. */
  perArea?: boolean
  currency: string
  disabled?: boolean
  onChange: (labor: { includesLabor?: boolean; price?: number | null }) => void
}) {
  const t = useT('catalog')
  const tc = useT('common')
  return (
    <div className="flex flex-col gap-2.5 rounded-lg border bg-muted/30 p-3" data-testid="catalog-labor">
      <CheckboxField checked={included} onChange={(includesLabor) => onChange({ includesLabor })} label={t('laborLabel')} disabled={disabled} />
      {included && (
        <Field label={t(perArea ? 'laborPerArea' : 'laborPerUnit')} hint={t(perArea ? 'laborHintPaint' : 'laborHint')}>
          <NumberField value={price} min={0} decimals={2} optional unit={currency} placeholder={tc('toBeDefined')} disabled={disabled} onChange={(v) => onChange({ price: v })} />
        </Field>
      )}
    </div>
  )
}

/** The price and, below it, the labour when the product has it. */
export function PriceWithLabor({ price, includesLabor, laborPrice, currency }: { price: number | null; includesLabor: boolean; laborPrice: number | null; currency: string }) {
  const t = useT('catalog')
  const tc = useT('common')
  const f = useUnits()
  return (
    <>
      {price === null ? <span className="text-muted-foreground">{tc('toBeDefined')}</span> : f.money(price, currency)}
      {includesLabor && <span className="block text-xs text-muted-foreground">{laborPrice === null ? t('laborPending') : t('laborLine', { price: f.money(laborPrice, currency) })}</span>}
    </>
  )
}
