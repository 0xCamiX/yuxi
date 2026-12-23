// Where each unit of what is already installed is: on a wall seen from
// outside, or on the roof seen from above. The units are dragged on the
// drawing, or their place is typed.

import { useState } from 'react'
import { Field, QuantityField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { FacadePlan } from '@yuxi/ui/features/proposal/FacadePlan'
import { hasUnit, stillPicked, type PickedUnit, type PlanMove, type PlanPoint } from '@yuxi/ui/features/proposal/plan-selection'
import { RoofPlan } from '@yuxi/ui/features/proposal/RoofPlan'
import { EXISTING_FAN_DIAMETER_CM, existingRoofSpots, existingWallSpots, fanHeightRange, wallLength } from '@yuxi/ui/lib/geometry'
import type { BuildingModel, ExistingVentilation, WallId, WallSpot } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'

/** With more units than this, only the picked ones are listed with their figures. */
const MAX_LISTED = 8

/** The units of a fan on its wall. */
export function WallPlaces({ model, item, wall, onPlace }: { model: BuildingModel; item: ExistingVentilation; wall: WallId; onPlace: (index: number, spot: WallSpot) => void }) {
  const t = useT('model')
  const spots = existingWallSpots(model, item)
  const recorded = item.spots?.length ?? 0
  const length = wallLength(model, wall)
  const [low, high] = fanHeightRange(model, item.diameterCm ?? EXISTING_FAN_DIAMETER_CM)
  return (
    <div className="flex flex-col gap-2" data-testid={`vent-spots-${item.id}`}>
      <span className="text-xs font-medium text-muted-foreground">{t('ventSpots')}</span>
      <div className="relative h-44 w-full rounded-md border bg-muted/20">
        <FacadePlan className="absolute inset-0" model={model} wall={wall} selectedId={item.id} onMoveExisting={(id, index, spot) => id === item.id && onPlace(index, spot)} />
      </div>
      {recorded < spots.length && <p className="text-xs leading-snug text-muted-foreground">{t('ventSpotsSpread')}</p>}
      <div className="flex flex-col gap-1.5">
        {spots.map((spot, index) => (
          <div key={index} className="grid grid-cols-[5.5rem_1fr_1fr] items-end gap-2">
            <span className="pb-2 text-xs text-muted-foreground">{t(item.kind === 'supply_fan' ? 'ventUnit' : 'ventExhaustUnit', { number: index + 1 })}</span>
            <Field label={t('ventSpotPosition')}>
              <QuantityField quantity="length" value={spot.positionM} min={0} max={length} decimals={2} onChange={(v) => v !== null && onPlace(index, { ...spot, positionM: v })} />
            </Field>
            <Field label={t('ventSpotHeight')}>
              <QuantityField quantity="length" value={spot.heightM} min={low} max={high} decimals={2} onChange={(v) => v !== null && onPlace(index, { ...spot, heightM: v })} />
            </Field>
          </div>
        ))}
      </div>
      <p className="text-xs leading-snug text-muted-foreground">{t('ventSpotsHint')}</p>
    </div>
  )
}

/** The units of a wind turbine, or of an exhaust fan on the roof, on the plan of the roof. */
export function RoofPlaces({ model, item, onPlace }: { model: BuildingModel; item: ExistingVentilation; onPlace: (moves: PlanMove[]) => void }) {
  const t = useT('model')
  const f = useUnits()
  const { lengthM, widthM } = model.envelope
  const places = existingRoofSpots(model, item)
  const contents = { groups: [{ positions: places }] }
  const recorded = item.roofSpots?.length ?? 0
  const [picks, setPicks] = useState<PickedUnit[]>([])
  const picked = stillPicked(picks, contents)
  const listed = places.map((at, index) => ({ at, index })).filter(({ index }) => places.length <= MAX_LISTED || hasUnit(picked, { group: 0, index }))
  const put = (index: number, position: PlanPoint) => onPlace([{ group: 0, index, position }])
  return (
    <div className="flex flex-col gap-2" data-testid={`vent-roof-${item.id}`}>
      <span className="text-xs font-medium text-muted-foreground">{t('ventSpots')}</span>
      <div className="relative h-56 w-full rounded-md border bg-muted/20">
        <RoofPlan
          className="absolute inset-0"
          model={model}
          proposal={contents}
          existing={model.existingVentilation.filter((v) => v.id !== item.id)}
          unitLabel={({ index, at }) => t('ventRoofUnitLabel', { number: index + 1, x: f.length(at[0], 2), y: f.length(at[1], 2) })}
          onMove={onPlace}
          picked={picked}
          onPick={setPicks}
        />
      </div>
      {recorded < places.length && <p className="text-xs leading-snug text-muted-foreground">{t('ventRoofSpread')}</p>}
      <div className="flex flex-col gap-1.5">
        {listed.map(({ at, index }) => (
          <div key={index} className="grid grid-cols-[5.5rem_1fr_1fr] items-end gap-2">
            <span className="pb-2 text-xs text-muted-foreground">{t('ventExhaustUnit', { number: index + 1 })}</span>
            <Field label={t('ventRoofAlong')}>
              <QuantityField quantity="length" value={at[0]} min={0} max={lengthM} decimals={2} onChange={(v) => v !== null && put(index, [v, at[1]])} />
            </Field>
            <Field label={t('ventRoofFrom')}>
              <QuantityField quantity="length" value={at[1]} min={0} max={widthM} decimals={2} onChange={(v) => v !== null && put(index, [at[0], v])} />
            </Field>
          </div>
        ))}
      </div>
      <p className="text-xs leading-snug text-muted-foreground">
        {t('ventRoofHint')}
        {places.length > 1 && ` ${t('ventRoofSeveral')}`}
        {places.length > MAX_LISTED && ` ${t('ventRoofPick')}`}
      </p>
    </div>
  )
}
