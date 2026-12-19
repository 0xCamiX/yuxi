// Heat and the ventilation the building already has. Both change the result
// as much as the geometry does: heat drives the stack effect, and what is
// installed counts before anything new is proposed. Heat comes from the roof
// under the sun and from the sources inside, each a red box that can be moved.

import { useState } from 'react'
import { cn } from 'cn'
import { ChevronDownIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Field, FieldGrid, IconButton, NumberField, QuantityField, Section, SelectField, TextField, type Option } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { FacadePlan } from '@yuxi/ui/features/proposal/FacadePlan'
import { EXISTING_SUPPLY_DIAMETER_CM, existingSupplySpots, fanHeightRange, WALLS, wallLength } from '@yuxi/ui/lib/geometry'
import type { BuildingModel, ExistingVentilation, HeatSource, WallSpot } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { HEAT_UNITS, kwTo, toKw, useHeatUnit } from '@yuxi/ui/lib/heat'
import { useSession } from '@/stores/session'
import { nextId } from '../openings'
import { UNIT, useEnumOptions, VENT_KINDS } from '../options'
import { ElementFindings, ITEM_CARD, SELECTED_CARD, type TabProps } from './shared'

/**
 * How the heat of a source is known: by its nameplate power, by the
 * temperature measured on it, or both (the power drives the result; the
 * temperature is kept and shown with it).
 */
type HeatMode = 'power' | 'temperature' | 'both'
/** Length, width and height of the box a source starts as, in metres. */
type BoxSize = [lengthM: number, widthM: number, heightM: number]
const DEFAULT_BOX: BoxSize = [1, 1, 1]

export function HeatTab({ model, edit, findings, selection, onSelect }: TabProps & { selection: string | null; onSelect: (id: string) => void }) {
  const t = useT('model')
  const te = useT('enums')
  const f = useUnits()
  const options = useEnumOptions()
  const typicalLoads = useSession((s) => s.lists?.typicalLoads) ?? []
  // A source with neither value yet keeps the mode the advisor picked for it.
  const [modes, setModes] = useState<Record<string, HeatMode>>({})
  const modeOf = (source: HeatSource): HeatMode =>
    source.powerKw !== null && source.surfaceTempC !== null ? 'both' : modes[source.id] === 'both' ? 'both' : source.powerKw !== null ? 'power' : source.surfaceTempC !== null ? 'temperature' : (modes[source.id] ?? 'power')
  const modeOptions: Option<HeatMode>[] = [
    { value: 'power', label: t('heatModePower') },
    { value: 'temperature', label: t('heatModeTemperature') },
    { value: 'both', label: t('heatModeBoth') },
  ]
  const heatUnit = useHeatUnit((x) => x.unit)
  const setHeatUnit = useHeatUnit((x) => x.setUnit)
  const setMode = (id: string, mode: HeatMode) => {
    setModes((current) => ({ ...current, [id]: mode }))
    // With one mode only that value is kept; with both, the core takes the power and the temperature stays as a reading.
    if (mode !== 'both') updateSource(id, (h) => (mode === 'power' ? (h.surfaceTempC = null) : (h.powerKw = null)), true)
  }

  const updateSource = (id: string, mutate: (h: HeatSource) => void, atomic = false) =>
    edit((m) => {
      const h = m.heatSources.find((x) => x.id === id)
      if (h) mutate(h)
    }, { atomic })
  const updateVent = (id: string, mutate: (v: ExistingVentilation) => void, atomic = false) =>
    edit((m) => {
      const v = m.existingVentilation.find((x) => x.id === id)
      if (v) mutate(v)
    }, { atomic })

  /** Puts one unit of an installed supply fan at `spot`: the units not placed before keep where they were counted. */
  const placeVent = (id: string, index: number, spot: WallSpot) =>
    updateVent(id, (v) => {
      const spots = existingSupplySpots(model, v)
      if (index >= spots.length) return
      spots[index] = spot
      v.spots = spots
    })

  const addSource = (description: string, powerKw: number | null, mode: HeatMode = 'power', size: BoxSize = DEFAULT_BOX) => {
    const id = nextId(model.heatSources, 'H')
    setModes((current) => ({ ...current, [id]: mode }))
    edit(
      (m) => {
        // A machine larger than the building is cut down to it.
        const [lengthM, widthM, heightM] = [Math.min(size[0], m.envelope.lengthM), Math.min(size[1], m.envelope.widthM), size[2]]
        m.heatSources.push({
          id, description, powerKw, surfaceTempC: null,
          xM: m.envelope.lengthM / 2, yM: m.envelope.widthM / 2, zM: 0,
          lengthM, widthM, heightM,
          confidence: 1, photos: [], origin: 'advisor',
        })
      },
      { atomic: true },
    )
    onSelect(id)
  }
  const sizeText = (size: BoxSize) => `${size.map((side) => f.num(f.toUser.length(side), 1)).join(' × ')} ${f.symbol.length}`
  const addVent = () => {
    const id = nextId(model.existingVentilation, 'X')
    edit((m) => void m.existingVentilation.push({ id, kind: 'wind_turbine', quantity: 1, description: '', throatCm: 50, areaM2: null, flowM3h: null, wall: null, spots: [], diameterCm: null, confidence: 1, photos: [], origin: 'advisor' }), { atomic: true })
    onSelect(id)
  }

  return (
    <>
      <Section title={t('roofHeat')} description={t('roofHeatText')}>
        <div className="flex flex-col gap-3" data-testid="heat-roof">
          <ElementFindings findings={findings} elements={['roof']} />
          <FieldGrid>
            <Field label={t('roofMeasuredAbove')} hint={t('roofMeasuredAboveHint')}>
              <QuantityField quantity="temp" optional value={model.roof.measuredSurfaceTempC} min={-20} max={120} decimals={1} placeholder={t('missingPlaceholder')} onChange={(v) => edit((m) => (m.roof.measuredSurfaceTempC = v))} />
            </Field>
            <Field label={t('roofMeasuredBelow')} hint={t('roofMeasuredBelowHint')}>
              <QuantityField quantity="temp" optional value={model.roof.measuredUndersideTempC} min={-20} max={120} decimals={1} placeholder={t('missingPlaceholder')} onChange={(v) => edit((m) => (m.roof.measuredUndersideTempC = v))} />
            </Field>
          </FieldGrid>
          <p className="text-xs leading-snug text-muted-foreground">{t('roofHeatNote')}</p>
        </div>
      </Section>

      <Section
        title={t('heatSources')}
        description={t('heatSourcesText')}
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" data-testid="heat-add">
                <PlusIcon data-icon="inline-start" />
                {t('add')}
                <ChevronDownIcon data-icon="inline-end" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-80">
              <DropdownMenuItem onSelect={() => addSource('', null, 'temperature')} data-testid="heat-add-temperature">{t('heatByTemperature')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => addSource('', null)}>{t('heatBlank')}</DropdownMenuItem>
              {typicalLoads.length > 0 && <DropdownMenuSeparator />}
              {typicalLoads.map((load) => (
                <DropdownMenuItem key={load.id} onSelect={() => addSource(te.dyn(`load.${load.id}`), load.powerKw, 'power', [load.lengthM, load.widthM, load.heightM])} data-testid={`heat-add-${load.id}`}>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{te.dyn(`load.${load.id}`)}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{sizeText([load.lengthM, load.widthM, load.heightM])}</span>
                  </span>
                  <span className="ml-auto text-xs text-muted-foreground tabular-nums">{f.num(load.powerKw, 1)} {UNIT.power}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        }
      >
        <div className="flex flex-col gap-3">
          {model.heatSources.length === 0 && <p className="text-sm text-muted-foreground">{t('heatEmpty')}</p>}
          {model.heatSources.map((source) => (
            <div key={source.id} className={cn(ITEM_CARD, selection === source.id && SELECTED_CARD)} onFocusCapture={() => selection !== source.id && onSelect(source.id)} data-testid={`heat-${source.id}`}>
              <div className="flex items-center gap-2">
                <TextField className="flex-1" value={source.description} placeholder={t('heatPlaceholder')} aria-label={t('heatDescription')} onChange={(v) => updateSource(source.id, (h) => (h.description = v))} />
                <IconButton icon={Trash2Icon} label={t('removeHeat')} className="text-destructive hover:text-destructive" onClick={() => edit((m) => void (m.heatSources = m.heatSources.filter((h) => h.id !== source.id)), { atomic: true })} />
              </div>
              <ElementFindings findings={findings} elements={[source.id]} />
              <FieldGrid>
                <Field label={t('heatKnownBy')}>
                  <SelectField value={modeOf(source)} options={modeOptions} onChange={(mode) => setMode(source.id, mode)} />
                </Field>
                {modeOf(source) !== 'temperature' && (
                  <Field className={modeOf(source) === 'both' ? 'col-span-full' : undefined} label={t('heatToAir')}>
                    <div className="flex items-center gap-1.5">
                      <NumberField
                        className="flex-1"
                        optional
                        value={source.powerKw === null ? null : kwTo(source.powerKw, heatUnit)}
                        min={0}
                        max={kwTo(5000, heatUnit)}
                        decimals={heatUnit === 'W' ? 0 : 2}
                        placeholder={t('missingPlaceholder')}
                        onChange={(v) => updateSource(source.id, (h) => (h.powerKw = v === null ? null : toKw(v, heatUnit)))}
                        data-testid={`heat-power-${source.id}`}
                      />
                      <SelectField className="w-20" value={heatUnit} options={HEAT_UNITS.map((u) => ({ value: u, label: u }))} onChange={setHeatUnit} aria-label={t('heatUnit')} data-testid={`heat-unit-${source.id}`} />
                    </div>
                  </Field>
                )}
                {modeOf(source) !== 'power' && (
                  <Field label={t('heatSurfaceTemp')}>
                    <QuantityField quantity="temp" optional value={source.surfaceTempC} min={-30} max={1200} decimals={1} placeholder={t('missingPlaceholder')} onChange={(v) => updateSource(source.id, (h) => (h.surfaceTempC = v))} />
                  </Field>
                )}
              </FieldGrid>
              {modeOf(source) === 'temperature' && <p className="text-xs leading-snug text-muted-foreground">{t('heatSurfaceTempHint')}</p>}
              {modeOf(source) === 'both' && <p className="text-xs leading-snug text-muted-foreground">{t('heatBothHint')}</p>}
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{t('heatSize')}</span>
                <FieldGrid columns={3}>
                  <Field label={t('heatLength')}>
                    <QuantityField quantity="length" value={source.lengthM} min={0.1} max={model.envelope.lengthM} onChange={(v) => v !== null && updateSource(source.id, (h) => (h.lengthM = v))} />
                  </Field>
                  <Field label={t('heatWidth')}>
                    <QuantityField quantity="length" value={source.widthM} min={0.1} max={model.envelope.widthM} onChange={(v) => v !== null && updateSource(source.id, (h) => (h.widthM = v))} />
                  </Field>
                  <Field label={t('heatHeight')}>
                    <QuantityField quantity="length" value={source.heightM} min={0.1} max={60} onChange={(v) => v !== null && updateSource(source.id, (h) => (h.heightM = v))} />
                  </Field>
                </FieldGrid>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{t('heatPosition')}</span>
                <FieldGrid columns={3}>
                  <Field label={t('positionX')}>
                    <QuantityField quantity="length" optional value={source.xM} min={0} max={model.envelope.lengthM} onChange={(v) => updateSource(source.id, (h) => (h.xM = v))} />
                  </Field>
                  <Field label={t('positionY')}>
                    <QuantityField quantity="length" optional value={source.yM} min={0} max={model.envelope.widthM} onChange={(v) => updateSource(source.id, (h) => (h.yM = v))} />
                  </Field>
                  <Field label={t('heatBase')}>
                    <QuantityField quantity="length" value={source.zM} min={0} max={60} onChange={(v) => updateSource(source.id, (h) => (h.zM = v ?? 0))} />
                  </Field>
                </FieldGrid>
              </div>
            </div>
          ))}
          {model.heatSources.length > 0 && <p className="text-xs leading-snug text-muted-foreground">{t('heatDragHint')}</p>}
          {typicalLoads.length > 0 && <p className="text-xs leading-snug text-muted-foreground">{t('typicalLoadsHint')}</p>}
        </div>
      </Section>

      <Section
        title={t('existingVentilation')}
        description={t('existingVentilationText')}
        actions={
          <Button variant="outline" size="sm" onClick={addVent} data-testid="vent-add">
            <PlusIcon data-icon="inline-start" />
            {t('add')}
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          {model.existingVentilation.length === 0 && <p className="text-sm text-muted-foreground">{t('ventEmpty')}</p>}
          {model.existingVentilation.map((item) => (
            <div key={item.id} className={cn(ITEM_CARD, selection === item.id && SELECTED_CARD)} onFocusCapture={() => selection !== item.id && onSelect(item.id)} data-testid={`vent-${item.id}`}>
              <div className="flex items-center gap-2">
                <SelectField className="flex-1" aria-label={t('ventKind')} value={item.kind} options={options('existingVent', VENT_KINDS)} onChange={(kind) => updateVent(item.id, (v) => (v.kind = kind), true)} />
                <IconButton icon={Trash2Icon} label={t('removeVent')} className="text-destructive hover:text-destructive" onClick={() => edit((m) => void (m.existingVentilation = m.existingVentilation.filter((v) => v.id !== item.id)), { atomic: true })} />
              </div>
              <ElementFindings findings={findings} elements={[item.id]} />
              <FieldGrid>
                <Field label={t('quantity')}>
                  <NumberField
                    value={item.quantity}
                    min={1}
                    max={500}
                    decimals={0}
                    onChange={(n) =>
                      n !== null &&
                      updateVent(item.id, (v) => {
                        v.quantity = Math.round(n)
                        // A unit taken away takes its place with it.
                        if (v.spots && v.spots.length > v.quantity) v.spots = v.spots.slice(0, v.quantity)
                      })
                    }
                  />
                </Field>
                {item.kind === 'wind_turbine' && (
                  <Field label={t('throat')}>
                    <NumberField optional value={item.throatCm} min={5} max={200} decimals={0} unit={UNIT.throat} onChange={(n) => updateVent(item.id, (v) => (v.throatCm = n))} />
                  </Field>
                )}
                {item.kind === 'roof_opening' && (
                  <Field label={t('freeAreaPerUnit')}>
                    <QuantityField quantity="area" optional value={item.areaM2} min={0.01} max={500} onChange={(n) => updateVent(item.id, (v) => (v.areaM2 = n))} />
                  </Field>
                )}
                {(item.kind === 'exhaust_fan' || item.kind === 'supply_fan') && (
                  <Field label={t('flowPerUnit')}>
                    <QuantityField quantity="flow" optional value={item.flowM3h} min={1} max={500000} decimals={0} onChange={(n) => updateVent(item.id, (v) => (v.flowM3h = n))} />
                  </Field>
                )}
                {item.kind === 'supply_fan' && (
                  <Field label={t('ventWall')} hint={t('ventWallHint')}>
                    <SelectField
                      value={item.wall}
                      placeholder={t('ventWallPick')}
                      options={WALLS.map((id) => ({ value: id, label: model.walls[id].partyWall ? t('wallOptionParty', { wall: id }) : te.dyn(`wall.${id}`) }))}
                      onChange={(wall) => updateVent(item.id, (v) => (v.wall = wall))}
                      data-testid={`vent-wall-${item.id}`}
                    />
                  </Field>
                )}
                {item.kind === 'supply_fan' && (
                  <Field label={t('ventDiameter')} hint={t('ventDiameterHint')}>
                    <NumberField optional value={item.diameterCm ?? null} min={20} max={200} decimals={0} unit={UNIT.throat} placeholder={String(EXISTING_SUPPLY_DIAMETER_CM)} onChange={(n) => updateVent(item.id, (v) => (v.diameterCm = n))} />
                  </Field>
                )}
              </FieldGrid>
              {item.kind === 'supply_fan' && <SupplySpots model={model} item={item} onPlace={(index, spot) => placeVent(item.id, index, spot)} />}
            </div>
          ))}
        </div>
      </Section>
    </>
  )
}

/** Where each unit of an installed supply fan is: its wall seen from outside, where they are dragged, and the centre of each one. */
function SupplySpots({ model, item, onPlace }: { model: BuildingModel; item: ExistingVentilation; onPlace: (index: number, spot: WallSpot) => void }) {
  const t = useT('model')
  if (!item.wall) return <p className="text-xs text-muted-foreground">{t('ventSpotsNoWall')}</p>
  const spots = existingSupplySpots(model, item)
  const recorded = item.spots?.length ?? 0
  const length = wallLength(model, item.wall)
  const [low, high] = fanHeightRange(model, item.diameterCm ?? EXISTING_SUPPLY_DIAMETER_CM)
  return (
    <div className="flex flex-col gap-2" data-testid={`vent-spots-${item.id}`}>
      <span className="text-xs font-medium text-muted-foreground">{t('ventSpots')}</span>
      <div className="relative h-44 w-full rounded-md border bg-muted/20">
        <FacadePlan className="absolute inset-0" model={model} wall={item.wall} selectedId={item.id} onMoveExisting={(id, index, spot) => id === item.id && onPlace(index, spot)} />
      </div>
      {recorded < spots.length && <p className="text-xs leading-snug text-muted-foreground">{t('ventSpotsSpread')}</p>}
      <div className="flex flex-col gap-1.5">
        {spots.map((spot, index) => (
          <div key={index} className="grid grid-cols-[5.5rem_1fr_1fr] items-end gap-2">
            <span className="pb-2 text-xs text-muted-foreground">{t('ventUnit', { number: index + 1 })}</span>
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
