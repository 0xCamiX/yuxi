// One opening the AI was unsure about. The measurements it could not estimate
// come first and start empty: the typical value the system filled in is only
// offered as an example, and typing over it clears the pending mark.

import { useState } from 'react'
import { Field, FieldGrid, Notice, NumberField, QuantityField, SwitchField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { wallLength } from '@yuxi/ui/lib/geometry'
import type { Opening, PendingField } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { confirmOpening, setMeasure } from '../openings'
import { UNIT } from '../options'
import { SupportingPhotos } from '../photos'
import { resolveQuestions } from '../questions'
import { ConfirmButton, RemoveButton, StepActions, StepHeading, type StepProps } from './parts'

const NAME_KEY = { widthM: 'pendingWidthM', heightM: 'pendingHeightM', sillHeightM: 'pendingSillHeightM', positionM: 'pendingPositionM', openableFraction: 'pendingOpenableFraction' } as const
type LengthField = Exclude<PendingField, 'openableFraction'>

export function OpeningStep({ opening, model, edit, photos, onDone }: StepProps & { opening: Opening }) {
  const t = useT('model')
  const te = useT('enums')
  const f = useUnits()
  // What was missing when the step opened: it keeps the fields in place while they are being filled.
  const [asked] = useState<PendingField[]>(() => [...opening.pendingFields])
  const missing = (field: PendingField) => opening.pendingFields.includes(field)
  const ready = asked.every((field) => !missing(field))
  const length = wallLength(model, opening.wall)

  const update = (mutate: (o: Opening) => void, atomic = false) =>
    edit((m) => {
      const o = m.openings.find((x) => x.id === opening.id)
      if (o) mutate(o)
    }, { atomic })
  const label = (name: string, field: PendingField) => (missing(field) ? t('fieldMissing', { name }) : name)
  const order = (field: PendingField) => (asked.includes(field) ? 'order-1' : 'order-2')
  const example = (field: LengthField) => t('assistantExample', { value: f.num(f.toUser.length(opening[field]), 2) })
  const lengthField = (field: LengthField, min: number, max: number) => (
    <QuantityField quantity="length" optional value={missing(field) ? null : opening[field]} min={min} max={max} placeholder={example(field)} onChange={(v) => v !== null && update((o) => setMeasure(o, field, v))} />
  )
  const names = new Intl.ListFormat(t.locale, { type: 'conjunction' }).format(asked.map((field) => t(NAME_KEY[field])))

  return (
    <>
      <StepHeading title={t('assistantOpeningTitle', { kind: te.dyn(`openingKind.${opening.kind}`), id: opening.id, wall: te.dyn(`wall.${opening.wall}`) })}>
        {asked.length > 0
          ? t('assistantOpeningMissing', { fields: names })
          : opening.origin === 'ai'
            ? t('assistantOpeningLowConfidence', { percent: f.num(opening.confidence * 100, 0) })
            : t('assistantOpeningConfirmed')}
      </StepHeading>
      <SupportingPhotos labels={opening.photos} photos={photos} />
      {opening.note && <p className="text-xs leading-snug text-muted-foreground">{t('aiNote', { note: opening.note })}</p>}
      <FieldGrid>
        <Field label={label(t('width'), 'widthM')} className={order('widthM')}>
          {lengthField('widthM', 0.1, length)}
        </Field>
        <Field label={label(t('height'), 'heightM')} className={order('heightM')}>
          {lengthField('heightM', 0.1, 60)}
        </Field>
        <Field label={label(t('sillHeight'), 'sillHeightM')} hint={t('sillHint')} className={order('sillHeightM')}>
          {lengthField('sillHeightM', 0, 60)}
        </Field>
        <Field label={label(t('positionFromLeft'), 'positionM')} hint={t('positionFromLeftHint', { length: f.length(length, 1) })} className={order('positionM')}>
          {lengthField('positionM', 0, length)}
        </Field>
        <Field label={label(t('openablePart'), 'openableFraction')} hint={t('openableHintFixed')} className={order('openableFraction')}>
          <NumberField
            optional
            value={missing('openableFraction') ? null : opening.openableFraction * 100}
            min={0}
            max={100}
            decimals={0}
            unit={UNIT.percent}
            placeholder={t('assistantExample', { value: f.num(50, 0) })}
            onChange={(v) => v !== null && update((o) => setMeasure(o, 'openableFraction', v / 100))}
          />
        </Field>
      </FieldGrid>
      <div className="flex flex-col gap-2">
        <SwitchField checked={opening.insectScreen} label={t('insectScreen')} onChange={(v) => update((o) => (o.insectScreen = v))} />
        <SwitchField checked={opening.securityBars} label={t('securityBars')} onChange={(v) => update((o) => (o.securityBars = v))} />
      </div>
      <StepActions
        secondary={
          <RemoveButton
            label={t('assistantOpeningRemove')}
            onRemove={() => {
              edit((m) => void (m.openings = m.openings.filter((o) => o.id !== opening.id)), { atomic: true })
              onDone()
            }}
          />
        }
      >
        <ConfirmButton
          label={t('assistantConfirmMeasures')}
          blockedBy={!ready && t('assistantTypeMissingFirst')}
          onConfirm={() => {
            edit((m) => {
              const o = m.openings.find((x) => x.id === opening.id)
              if (!o) return
              confirmOpening(o)
              resolveQuestions(m, { kind: 'opening', id: opening.id }, t('answerMeasuresConfirmed'))
            }, { atomic: true })
            onDone()
          }}
        />
      </StepActions>
    </>
  )
}

/** Shown when going back to an item that was removed from the model. */
export function RemovedNotice() {
  const t = useT('model')
  return <Notice tone="neutral">{t('assistantItemRemoved')}</Notice>
}
