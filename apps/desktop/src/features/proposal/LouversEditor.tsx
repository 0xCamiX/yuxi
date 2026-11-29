// Low inlet louvers the proposal adds, so the turbines are not starved of air.
// The recommendation places them; the advisor can resize, move, add or remove.

import { PlusIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Field, FieldGrid, IconButton, QuantityField, SelectField, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { WALLS, wallLength } from '@yuxi/ui/lib/geometry'
import type { BuildingModel, Opening } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'

export function LouversEditor({ louvers, model, onChange, onAdd }: {
  louvers: Opening[]
  model: BuildingModel
  onChange: (mutate: (louvers: Opening[]) => void) => void
  onAdd: () => void
}) {
  const t = useT('proposal')
  const te = useT('enums')
  const f = useUnits()
  const walls = WALLS.filter((id) => !model.walls[id].partyWall)
  const edit = (id: string, mutate: (louver: Opening) => void) =>
    onChange((list) => {
      const louver = list.find((x) => x.id === id)
      if (louver) mutate(louver)
    })

  return (
    <div className="flex flex-col gap-3">
      {louvers.length === 0 && <p className="text-sm text-muted-foreground">{t('louversEmpty')}</p>}
      {louvers.map((louver) => {
        const length = wallLength(model, louver.wall)
        return (
          <div key={louver.id} className="flex flex-col gap-3 rounded-lg border p-3" data-testid="proposal-louver">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 text-sm leading-tight">
                <span className="font-medium">{louver.id}</span>
                <span className="block text-xs text-muted-foreground">{t('louverArea', { area: f.area(louver.widthM * louver.heightM, 2) })}</span>
              </span>
              <SelectField
                size="sm"
                className="w-28 shrink-0"
                aria-label={t('louverWall', { id: louver.id })}
                value={louver.wall}
                options={[...new Set([...walls, louver.wall])].map((id) => ({ value: id, label: te.dyn(`wall.${id}`) }))}
                onChange={(wall) =>
                  edit(louver.id, (x) => {
                    x.wall = wall
                    x.positionM = Math.min(x.positionM, wallLength(model, wall))
                  })
                }
              />
              <IconButton icon={Trash2Icon} label={t('removeLouver', { id: louver.id })} onClick={() => onChange((list) => void list.splice(list.findIndex((x) => x.id === louver.id), 1))} />
            </div>
            <FieldGrid columns={2}>
              <Field label={t('louverWidth')}>
                <QuantityField quantity="length" value={louver.widthM} min={0.1} max={length} decimals={2} onChange={(v) => v !== null && edit(louver.id, (x) => (x.widthM = v))} />
              </Field>
              <Field label={t('louverHeight')}>
                <QuantityField quantity="length" value={louver.heightM} min={0.1} max={model.envelope.eaveHeightM} decimals={2} onChange={(v) => v !== null && edit(louver.id, (x) => (x.heightM = v))} />
              </Field>
              <Field label={t('louverSill')}>
                <QuantityField quantity="length" value={louver.sillHeightM} min={0} max={model.envelope.eaveHeightM} decimals={2} onChange={(v) => v !== null && edit(louver.id, (x) => (x.sillHeightM = v))} />
              </Field>
              <Field label={t('louverPosition')}>
                <QuantityField quantity="length" value={louver.positionM} min={0} max={length} decimals={2} onChange={(v) => v !== null && edit(louver.id, (x) => (x.positionM = v))} />
              </Field>
            </FieldGrid>
          </div>
        )
      })}
      <Tip label={walls.length === 0 ? t('louverNoWall') : t('addLouverHint')}>
        <span className="inline-flex self-start">
          <Button variant="outline" size="sm" disabled={walls.length === 0} data-testid="proposal-add-louver" onClick={onAdd}>
            <PlusIcon />
            {t('addLouver')}
          </Button>
        </span>
      </Tip>
      {louvers.length > 0 && <p className="text-xs leading-snug text-muted-foreground">{t('louversNote')}</p>}
    </div>
  )
}
