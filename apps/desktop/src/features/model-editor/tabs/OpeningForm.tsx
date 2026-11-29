// Detail form of the selected opening. Every change shows at once in the 3D view.

import { CopyIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Slider } from '@yuxi/ui/components/ui/slider'
import { Field, FieldGrid, IconButton, Notice, NumberField, QuantityField, Section, SelectField, SwitchField, TextField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { pointOnWall, roofHeight, wallLength, WALLS } from '@yuxi/ui/lib/geometry'
import type { Opening, PendingField, Photo } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { confirmOpening, moveToWall, OPENING_KINDS, positionRange, setMeasure } from '../openings'
import { UNIT, useEnumOptions } from '../options'
import { SupportingPhotos } from '../photos'
import { ElementFindings, type TabProps } from './shared'

export function OpeningForm({ opening, model, edit, findings, threshold, photos, onDuplicate, onRemove }: TabProps & {
  opening: Opening
  threshold: number
  photos: Photo[]
  onDuplicate: () => void
  onRemove: () => void
}) {
  const t = useT('model')
  const te = useT('enums')
  const f = useUnits()
  const options = useEnumOptions()
  const length = wallLength(model, opening.wall)
  const [minPosition, maxPosition] = positionRange(model, opening)
  const wallHeight = roofHeight(model, ...pointOnWall(model, opening.wall, opening.positionM))

  const update = (mutate: (o: Opening) => void, atomic = false) =>
    edit((m) => {
      const o = m.openings.find((x) => x.id === opening.id)
      if (o) mutate(o)
    }, { atomic })
  const measure = (field: PendingField) => (v: number | null) => v !== null && update((o) => setMeasure(o, field, v))
  // A measurement the AI could not see still holds a typical value: say so on its label.
  const label = (name: string, field: PendingField) => (opening.pendingFields.includes(field) ? t('fieldMissing', { name }) : name)

  return (
    <Section
      title={t('openingTitle', { kind: te.dyn(`openingKind.${opening.kind}`), id: opening.id })}
      actions={
        <>
          <IconButton icon={CopyIcon} label={t('duplicate')} keys="mod+d" onClick={onDuplicate} data-testid="opening-duplicate" />
          <IconButton icon={Trash2Icon} label={t('removeOpening')} keys="delete" className="text-destructive hover:text-destructive" onClick={onRemove} data-testid="opening-remove" />
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="opening-form">
        {opening.origin === 'ai' && (
          <Notice
            tone={opening.confidence < threshold || opening.pendingFields.length > 0 ? 'warning' : 'info'}
            action={
              <Button variant="outline" size="sm" onClick={() => update(confirmOpening, true)} data-testid="opening-confirm">
                {t('markConfirmed')}
              </Button>
            }
          >
            {t('estimatedByAi', { percent: f.num(opening.confidence * 100, 0) })}
          </Notice>
        )}
        <ElementFindings findings={findings} elements={[opening.id]} />
        {opening.photos.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">{t('supportingPhotos')}</span>
            <SupportingPhotos labels={opening.photos} photos={photos} />
          </div>
        )}
        <FieldGrid>
          <Field label={t('kind')}>
            <SelectField value={opening.kind} options={options('openingKind', OPENING_KINDS)} onChange={(v) => update((o) => (o.kind = v))} />
          </Field>
          <Field label={t('wall')}>
            <SelectField
              value={opening.wall}
              options={WALLS.map((id) => ({ value: id, label: model.walls[id].partyWall ? t('wallOptionParty', { wall: id }) : id }))}
              onChange={(v) => edit((m) => {
                const o = m.openings.find((x) => x.id === opening.id)
                if (o) moveToWall(m, o, v)
              }, { atomic: true })}
            />
          </Field>
          <Field label={label(t('positionCentre'), 'positionM')} hint={t('positionHint', { length: f.length(length, 1) })} span={2}>
            <div className="flex items-center gap-3">
              {/* The field is a <label>: without this, a click on the slider would move the focus to the number box. */}
              <span className="flex flex-1" onClick={(e) => e.preventDefault()}>
                <Slider
                  aria-label={t('positionCentre')}
                  min={minPosition}
                  max={maxPosition}
                  step={0.05}
                  disabled={maxPosition <= minPosition}
                  value={[Math.min(Math.max(opening.positionM, minPosition), maxPosition)]}
                  onValueChange={([v]) => measure('positionM')(Math.round(v * 100) / 100)}
                />
              </span>
              <QuantityField quantity="length" className="w-28 shrink-0" value={opening.positionM} min={0} max={length} onChange={measure('positionM')} />
            </div>
          </Field>
          <Field label={label(t('width'), 'widthM')}>
            <QuantityField quantity="length" value={opening.widthM} min={0.1} max={length} onChange={measure('widthM')} />
          </Field>
          <Field label={label(t('height'), 'heightM')}>
            <QuantityField quantity="length" value={opening.heightM} min={0.1} max={60} onChange={measure('heightM')} />
          </Field>
          <Field label={label(t('sillHeight'), 'sillHeightM')} hint={t('wallHeightThere', { height: f.length(wallHeight, 2) })}>
            <QuantityField quantity="length" value={opening.sillHeightM} min={0} max={60} onChange={measure('sillHeightM')} />
          </Field>
          <Field label={label(t('openablePart'), 'openableFraction')} hint={t('openableHint')}>
            <NumberField value={opening.openableFraction * 100} min={0} max={100} decimals={0} unit={UNIT.percent} onChange={(v) => v !== null && update((o) => setMeasure(o, 'openableFraction', v / 100))} />
          </Field>
        </FieldGrid>
        <div className="flex flex-col gap-2">
          <SwitchField checked={opening.insectScreen} label={t('insectScreen')} onChange={(v) => update((o) => (o.insectScreen = v))} />
          <SwitchField checked={opening.securityBars} label={t('securityBars')} onChange={(v) => update((o) => (o.securityBars = v))} />
        </div>
        <Field label={t('note')}>
          <TextField value={opening.note} onChange={(v) => update((o) => (o.note = v))} />
        </Field>
      </div>
    </Section>
  )
}
