// The editable tabs of a turbine model's detail panel. Each receives the draft
// and a `set(patch)`; the panel owns saving.

import { useMemo, useState } from 'react'
import { cn } from 'cn'
import { EmptyState, Field, FieldGrid, Notice, NumberField, Pill, SwitchField, TextField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { TurbineBase, TurbineModel } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { Separator } from '@/components/ui/separator'
import { CurveChart } from './CurveChart'
import { CurveEditor } from './CurveEditor'
import { LaborFields } from './pricing'
import { FACTOR_RANGE, THROAT_CD_RANGE, baseFits, flexNum, hasDuplicateWind, sortCurve } from './model'

export interface TabProps {
  draft: TurbineModel
  set: (patch: Partial<TurbineModel>) => void
  /** Engineer or admin: technical data. */
  canEdit: boolean
  /** Price and withdrawal. */
  isAdmin: boolean
  currency: string
}

export function DatasheetTab({ draft, set, canEdit, isAdmin, currency, nameMissing }: TabProps & { nameMissing: boolean }) {
  const t = useT('catalog')
  const tc = useT('common')
  return (
    <div className="flex flex-col gap-4">
      <FieldGrid>
        <Field label={tc('name')} span={2} error={nameMissing ? t('errorNameRequired') : undefined}>
          <TextField value={draft.name} onChange={(name) => set({ name })} placeholder={t('namePlaceholder')} disabled={!canEdit} autoFocus={draft.id === ''} />
        </Field>
        <Field label={t('nominalDiameter')}>
          <NumberField value={draft.nominalDiameterIn} min={1} decimals={1} unit={t('unitInches')} disabled={!canEdit} onChange={(v) => v !== null && set({ nominalDiameterIn: v })} />
        </Field>
        <Field label={t('throat')} hint={t('throatHint')}>
          <NumberField value={draft.throatCm} min={1} decimals={1} unit={t('unitCm')} disabled={!canEdit} onChange={(v) => v !== null && set({ throatCm: v })} />
        </Field>
        <Field label={t('material')} span={2}>
          <TextField value={draft.material} onChange={(material) => set({ material })} disabled={!canEdit} />
        </Field>
      </FieldGrid>
      <Separator />
      <div className="flex flex-col gap-3">
        <h4 className="text-sm font-semibold">{t('sales')}</h4>
        <FieldGrid>
          <Field label={tc('price')} hint={t('priceHint')}>
            <NumberField value={draft.price} min={0} decimals={2} optional unit={currency} placeholder={tc('toBeDefined')} disabled={!isAdmin} onChange={(price) => set({ price })} />
          </Field>
        </FieldGrid>
        <LaborFields
          included={draft.includesLabor}
          price={draft.laborPrice}
          currency={currency}
          disabled={!isAdmin}
          onChange={(labor) => set({ includesLabor: labor.includesLabor ?? draft.includesLabor, laborPrice: labor.price === undefined ? draft.laborPrice : labor.price })}
        />
        <SwitchField checked={draft.active} onChange={(active) => set({ active })} label={t('activeLabel')} description={t('activeHint')} disabled={!isAdmin} />
        {!isAdmin && <p className="text-xs leading-snug text-muted-foreground">{t('adminOnlySales')}</p>}
      </div>
    </div>
  )
}

export function CurveTab({ draft, set, canEdit }: TabProps) {
  const t = useT('catalog')
  const [focused, setFocused] = useState<number | null>(null)
  const preview = useMemo(() => sortCurve(draft.curve), [draft.curve])
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
        <div className="flex flex-col gap-2">
          <CurveEditor curve={draft.curve} onChange={(curve) => set({ curve })} disabled={!canEdit} onFocusPoint={setFocused} />
          {hasDuplicateWind(draft.curve) && <Notice tone="warning">{t('errorDuplicateWind')}</Notice>}
        </div>
        <CurveChart curve={preview} highlight={focused !== null ? draft.curve[focused] : null} />
      </div>
      <Separator />
      <FieldGrid>
        <Field label={t('curveSource')} span={2} hint={t('curveSourceHint')}>
          <TextField value={draft.curveSource} onChange={(curveSource) => set({ curveSource })} disabled={!canEdit} />
        </Field>
        <Field label={t('curveVersion')}>
          <TextField value={draft.curveVersion} onChange={(curveVersion) => set({ curveVersion })} disabled={!canEdit} />
        </Field>
        <Field label={t('curveDate')}>
          <TextField type="date" value={draft.curveDate} onChange={(curveDate) => set({ curveDate })} disabled={!canEdit} />
        </Field>
      </FieldGrid>
      <SwitchField checked={draft.curveProvisional} onChange={(curveProvisional) => set({ curveProvisional })} label={t('curveProvisionalLabel')} description={t('curveProvisionalHint')} disabled={!canEdit} />
    </div>
  )
}

export function ParametersTab({ draft, set, canEdit }: TabProps) {
  const t = useT('catalog')
  return (
    <div className="flex flex-col gap-4">
      <FieldGrid>
        <Field label={t('throatCd')} hint={t('throatCdHint')}>
          <NumberField value={draft.throatCd} min={THROAT_CD_RANGE[0]} max={THROAT_CD_RANGE[1]} decimals={2} step={0.05} disabled={!canEdit} onChange={(v) => v !== null && set({ throatCd: v })} />
        </Field>
        <Field label={t('startupWind')} hint={t('startupWindHint')}>
          <NumberField value={draft.startupWindMs} min={0} decimals={1} unit={t('unitMs')} disabled={!canEdit} onChange={(v) => v !== null && set({ startupWindMs: v })} />
        </Field>
        <Field label={t('correctionFactor')} hint={t('correctionFactorHint')}>
          <NumberField value={draft.correctionFactor} min={FACTOR_RANGE[0]} max={FACTOR_RANGE[1]} decimals={2} step={0.05} disabled={!canEdit} onChange={(v) => v !== null && set({ correctionFactor: v })} />
        </Field>
      </FieldGrid>
      <Notice tone="neutral">{t('suctionNote')}</Notice>
    </div>
  )
}

/** Read-only: the bases the proposal can pair with this throat. */
export function FittingBases({ bases, throatCm, currency }: { bases: TurbineBase[]; throatCm: number; currency: string }) {
  const t = useT('catalog')
  const tc = useT('common')
  const te = useT('enums')
  const f = useUnits()
  const fitting = bases.filter((b) => baseFits(b, throatCm))
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs leading-snug text-muted-foreground">{t('fittingBasesHint', { throat: flexNum(f, throatCm, 1) })}</p>
      {fitting.length === 0 ? (
        <EmptyState title={t('fittingBasesEmpty')} />
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {fitting.map((b) => (
            <li key={b.id} className={cn('flex flex-col gap-1 px-3 py-2.5', !b.active && 'text-muted-foreground')}>
              <div className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2 font-medium">
                  <span className="truncate">{b.name}</span>
                  {!b.active && <Pill>{t('withdrawn')}</Pill>}
                </span>
                <span className="shrink-0 tabular-nums">{b.price === null ? <span className="text-muted-foreground">{tc('toBeDefined')}</span> : f.money(b.price, currency)}</span>
              </div>
              <div className="text-xs text-muted-foreground">
                {b.roofMaterials.map((m) => te.dyn(`roofMaterial.${m}`)).join(', ')} · {b.throatCm === null ? t('baseAdjustable') : t('baseThroatValue', { throat: flexNum(f, b.throatCm, 1) })}
              </div>
              {b.note && <div className="text-xs leading-snug text-muted-foreground">{b.note}</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
