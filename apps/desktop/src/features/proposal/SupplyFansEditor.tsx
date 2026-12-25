// Industrial fans in the walls that blow outdoor air in, to make up for the
// inlets. The core sizes them for the target ("Make up to the target"); the
// advisor can move, resize, add or remove each one.

import { useEffect, useRef, useState } from 'react'
import { PlusIcon, Trash2Icon, WindIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Field, FieldGrid, IconButton, Notice, NumberField, QuantityField, SelectField, Spinner, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { WALLS, wallLength } from '@yuxi/ui/lib/geometry'
import type { BuildingModel, Catalog, FanPlacement, FanSpec, SupplyFan, SupplySizing } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { DEFAULT_SUPPLY_FAN, fanOf, maxFanHeight } from './proposal-utils'

/** The select's value for a fan typed by hand. */
const CUSTOM = '__custom'
const PLACEMENTS: FanPlacement[] = ['spread', 'windward']

export function SupplyFansEditor({ fans, model, catalog, targetAch, currency, withLabor, onChange, onAdd, onCompensate }: {
  fans: SupplyFan[]
  model: BuildingModel
  catalog: Catalog | null
  targetAch: number
  currency: string
  /** The proposal is quoted with labour: a fan typed by hand asks for its own. */
  withLabor: boolean
  onChange: (mutate: (fans: SupplyFan[]) => void) => void
  onAdd: () => void
  /** Sizes the fans of `fan` for the target and puts them in the proposal; undefined when it failed. */
  onCompensate: (fan: FanSpec) => Promise<SupplySizing | undefined>
}) {
  const t = useT('proposal')
  const tc = useT('common')
  const te = useT('enums')
  const f = useUnits()
  const walls = WALLS.filter((id) => !model.walls[id].partyWall)
  const like = fans.at(-1)
  const offered = (catalog?.fans ?? []).filter((x) => x.active)
  const [spec, setSpec] = useState<FanSpec>({
    diameterCm: like?.diameterCm ?? DEFAULT_SUPPLY_FAN.diameterCm,
    flowM3h: like?.flowM3h ?? DEFAULT_SUPPLY_FAN.flowM3h,
    heightM: like?.heightM ?? DEFAULT_SUPPLY_FAN.heightM,
    price: like?.price ?? null,
    laborPrice: like?.laborPrice ?? null,
    // A catalog fan by default: its curve is what makes the flow honest.
    modelId: like ? like.modelId : (offered[0]?.id ?? null),
    placement: 'spread',
  })
  // The catalog may arrive after the editor opens: offer its first fan until the advisor picks one.
  const picked = useRef(!!like)
  const firstOffered = offered[0]?.id ?? null
  useEffect(() => {
    if (!picked.current && firstOffered) setSpec((s) => (s.modelId ? s : { ...s, modelId: firstOffered }))
  }, [firstOffered])
  const specModel = fanOf(catalog, spec.modelId)
  const modelOptions = (current: string | null) => [
    ...offered.map((x) => ({ value: x.id, label: x.name })),
    // A withdrawn model still shows on the fans that use it.
    ...(current && !offered.some((x) => x.id === current) ? [{ value: current, label: fanOf(catalog, current)?.name ?? current }] : []),
    { value: CUSTOM, label: t('supplyModelCustom') },
  ]
  const pickSpecModel = (value: string) => {
    picked.current = true
    const x = value === CUSTOM ? null : fanOf(catalog, value)
    setSpec({ ...spec, modelId: x?.id ?? null, ...(x ? { diameterCm: x.diameterCm, flowM3h: x.curve[0]?.flowM3h ?? spec.flowM3h } : {}) })
  }
  const [sizing, setSizing] = useState<SupplySizing | null>(null)
  const [working, setWorking] = useState(false)
  const total = fans.reduce((sum, fan) => sum + fan.flowM3h, 0)
  const edit = (id: string, mutate: (fan: SupplyFan) => void) =>
    onChange((list) => {
      const fan = list.find((x) => x.id === id)
      if (fan) mutate(fan)
    })

  const compensate = async () => {
    setWorking(true)
    const result = await onCompensate(spec)
    setWorking(false)
    setSizing(result ?? null)
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3" data-testid="supply-compensate">
        <span className="text-sm font-medium">{t('supplyUnit')}</span>
        <Field label={t('supplyModel')} hint={specModel ? t('supplyModelHint') : undefined}>
          <SelectField value={spec.modelId ?? CUSTOM} options={modelOptions(spec.modelId ?? null)} onChange={pickSpecModel} data-testid="supply-model" />
        </Field>
        <FieldGrid columns={2}>
          <Field label={t('supplyFlow')} hint={t('supplyFlowHint')}>
            <QuantityField quantity="flow" value={specModel ? (specModel.curve[0]?.flowM3h ?? 0) : spec.flowM3h} min={100} max={200000} disabled={!!specModel} onChange={(v) => v !== null && setSpec({ ...spec, flowM3h: v })} />
          </Field>
          <Field label={t('supplyDiameter')}>
            <NumberField value={specModel ? specModel.diameterCm : spec.diameterCm} min={20} max={200} decimals={0} unit="cm" disabled={!!specModel} onChange={(v) => v !== null && setSpec({ ...spec, diameterCm: v })} />
          </Field>
          <Field label={t('supplyHeight')}>
            <QuantityField quantity="length" value={spec.heightM ?? DEFAULT_SUPPLY_FAN.heightM} min={0.2} max={maxFanHeight(model, spec.diameterCm)} decimals={2} onChange={(v) => v !== null && setSpec({ ...spec, heightM: v })} />
          </Field>
          {specModel ? (
            <Field label={t('supplyPrice')}>
              <p className="py-1.5 text-sm tabular-nums">{t('supplyModelPrice', { price: specModel.price === null ? tc('toBeDefined') : f.money(specModel.price, currency) })}</p>
            </Field>
          ) : (
            <Field label={t('supplyPrice')} hint={t('supplyPriceHint')}>
              <NumberField value={spec.price ?? null} min={0} decimals={2} optional unit={currency} placeholder={tc('toBeDefined')} onChange={(price) => setSpec({ ...spec, price })} />
            </Field>
          )}
          {withLabor && !specModel && (
            <Field label={t('laborFan')}>
              <NumberField value={spec.laborPrice ?? null} min={0} decimals={2} optional unit={currency} placeholder={tc('toBeDefined')} onChange={(laborPrice) => setSpec({ ...spec, laborPrice })} />
            </Field>
          )}
          <Field label={t('supplyPlacement')} hint={t('supplyPlacementHint')} span={2}>
            <SelectField value={spec.placement ?? 'spread'} options={PLACEMENTS.map((p) => ({ value: p, label: t.dyn(`placement.${p}`) }))} onChange={(placement) => setSpec({ ...spec, placement })} data-testid="supply-placement" />
          </Field>
        </FieldGrid>
        <Tip label={walls.length === 0 ? t('supplyNoWall') : t('compensateHint', { target: f.num(targetAch, 1) })}>
          <span className="inline-flex self-start">
            <Button size="sm" disabled={walls.length === 0 || working} data-testid="supply-compensate-run" onClick={() => void compensate()}>
              {working ? <Spinner /> : <WindIcon />}
              {t('compensate')}
            </Button>
          </span>
        </Tip>
        {sizing && <SizingNotice sizing={sizing} />}
      </div>

      {fans.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('supplyEmpty')}</p>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="supply-total">
          {t.n('supplyFanTotal', fans.length, { flow: f.flow(total) })}
        </p>
      )}
      {fans.map((fan) => {
        const length = wallLength(model, fan.wall)
        const fanModel = fanOf(catalog, fan.modelId)
        const gone = !!fan.modelId && !fanModel
        return (
          <div key={fan.id} className="flex flex-col gap-3 rounded-lg border p-3" data-testid="proposal-supply-fan">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 text-sm leading-tight">
                <span className="font-medium">{fanModel ? `${fan.id} · ${fanModel.name}` : fan.id}</span>
                <span className="block text-xs text-muted-foreground">{t('supplyFanDetail', { flow: f.flow(fan.flowM3h), diameter: `${f.num(fan.diameterCm, 0)} cm` })}</span>
              </span>
              <SelectField
                size="sm"
                className="w-28 shrink-0"
                aria-label={t('supplyFanWall', { id: fan.id })}
                value={fan.wall}
                options={[...new Set([...walls, fan.wall])].map((id) => ({ value: id, label: te.dyn(`wall.${id}`) }))}
                onChange={(wall) =>
                  edit(fan.id, (x) => {
                    x.wall = wall
                    x.positionM = Math.min(x.positionM, wallLength(model, wall))
                  })
                }
              />
              <IconButton icon={Trash2Icon} label={t('removeSupplyFan', { id: fan.id })} onClick={() => onChange((list) => void list.splice(list.findIndex((x) => x.id === fan.id), 1))} />
            </div>
            {gone && <Notice tone="warning">{t('supplyFanModelGone')}</Notice>}
            <Field label={t('supplyModel')}>
              <SelectField
                value={fan.modelId ?? CUSTOM}
                options={modelOptions(fan.modelId)}
                onChange={(value) =>
                  edit(fan.id, (x) => {
                    const picked = value === CUSTOM ? null : fanOf(catalog, value)
                    x.modelId = picked?.id ?? null
                    if (picked) {
                      x.diameterCm = picked.diameterCm
                      x.flowM3h = picked.curve[0]?.flowM3h ?? x.flowM3h
                      x.price = null
                      x.laborPrice = null
                    }
                  })
                }
              />
            </Field>
            <FieldGrid columns={2}>
              <Field label={t('supplyFlow')}>
                <QuantityField quantity="flow" value={fan.flowM3h} min={0} max={200000} disabled={!!fanModel} onChange={(v) => v !== null && edit(fan.id, (x) => (x.flowM3h = v))} />
              </Field>
              <Field label={t('supplyDiameter')}>
                <NumberField value={fan.diameterCm} min={20} max={200} decimals={0} unit="cm" disabled={!!fanModel} onChange={(v) => v !== null && edit(fan.id, (x) => (x.diameterCm = v))} />
              </Field>
              <Field label={t('supplyPosition')}>
                <QuantityField quantity="length" value={fan.positionM} min={0} max={length} decimals={2} onChange={(v) => v !== null && edit(fan.id, (x) => (x.positionM = v))} />
              </Field>
              <Field label={t('supplyHeight')}>
                <QuantityField quantity="length" value={fan.heightM} min={0.2} max={maxFanHeight(model, fan.diameterCm)} decimals={2} onChange={(v) => v !== null && edit(fan.id, (x) => (x.heightM = v))} />
              </Field>
              {!fan.modelId && (
                <Field label={t('supplyPrice')} span={withLabor ? 1 : 2}>
                  <NumberField value={fan.price} min={0} decimals={2} optional unit={currency} placeholder={tc('toBeDefined')} onChange={(price) => edit(fan.id, (x) => (x.price = price))} />
                </Field>
              )}
              {withLabor && !fan.modelId && (
                <Field label={t('laborFan')}>
                  <NumberField value={fan.laborPrice} min={0} decimals={2} optional unit={currency} placeholder={tc('toBeDefined')} onChange={(laborPrice) => edit(fan.id, (x) => (x.laborPrice = laborPrice))} />
                </Field>
              )}
            </FieldGrid>
          </div>
        )
      })}
      <Tip label={walls.length === 0 ? t('supplyNoWall') : t('addSupplyFanHint')}>
        <span className="inline-flex self-start">
          <Button variant="outline" size="sm" disabled={walls.length === 0} data-testid="proposal-add-supply-fan" onClick={onAdd}>
            <PlusIcon />
            {t('addSupplyFan')}
          </Button>
        </span>
      </Tip>
      {fans.length > 0 && <p className="text-xs leading-snug text-muted-foreground">{t('supplyNote')}</p>}
    </div>
  )
}

/** What the last sizing concluded, in words. */
function SizingNotice({ sizing }: { sizing: SupplySizing }) {
  const t = useT('proposal')
  const f = useUnits()
  const [before, after, target] = [f.num(sizing.achWithout, 1), f.num(sizing.achWith, 1), f.num(sizing.targetAch, 1)]
  if (sizing.quantity === 0 && sizing.meets) return <Notice tone="success">{t('compensateAlready', { target })}</Notice>
  if (sizing.quantity === 0) return <Notice tone="warning">{t('compensateNoRoom')}</Notice>
  if (!sizing.meets) return <Notice tone="warning">{t.n('compensateShort', sizing.quantity, { after, target })}</Notice>
  return (
    <Notice tone="success">
      {t.n('compensateDone', sizing.quantity, { before, after })} {t('compensateSaveHint')}
    </Notice>
  )
}
