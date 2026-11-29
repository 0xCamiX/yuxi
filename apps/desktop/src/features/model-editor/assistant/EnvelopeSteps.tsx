// Steps of the assistant about the building as a whole: where facade A faces,
// the roof and the ceiling.

import { Button } from '@yuxi/ui/components/ui/button'
import { Field, FieldGrid, NumberField, QuantityField, SelectField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { compassPoint } from '@yuxi/ui/lib/format'
import { useUnits } from '@yuxi/ui/lib/units'
import { CEILING_CONNECTIONS, ROOF_MATERIALS, ROOF_SHAPES, UNIT, useEnumOptions } from '../options'
import { resolveQuestions } from '../questions'
import { ConfirmButton, StepActions, StepHeading, type StepProps } from './parts'

export function BearingStep({ model, edit, onDone }: StepProps) {
  const t = useT('model')
  const te = useT('enums')
  const f = useUnits()
  const bearing = model.envelope.wallAAzimuthDeg
  const facing = te.dyn(`compass.${compassPoint(bearing)}`)
  return (
    <>
      <StepHeading title={t('assistantBearingTitle')}>{t('assistantBearingText')}</StepHeading>
      <Field label={t('facadeBearing')} hint={t('assistantBearingHint', { compass: facing })}>
        <NumberField value={bearing} min={0} max={359.9} decimals={0} unit={UNIT.degrees} onChange={(v) => v !== null && edit((m) => (m.envelope.wallAAzimuthDeg = v))} />
      </Field>
      <StepActions>
        <ConfirmButton
          label={t('assistantConfirmBearing')}
          onConfirm={() => {
            edit((m) => resolveQuestions(m, { kind: 'bearing' }, t('answerBearing', { degrees: f.num(bearing, 0), compass: facing })), { atomic: true })
            onDone()
          }}
        />
      </StepActions>
    </>
  )
}

export function RoofStep({ model, edit, onDone }: StepProps) {
  const t = useT('model')
  const f = useUnits()
  const options = useEnumOptions()
  const { envelope, roof } = model
  const flat = roof.shape === 'flat'
  return (
    <>
      <StepHeading title={t('assistantRoofTitle')}>{t('assistantRoofText')}</StepHeading>
      <FieldGrid>
        <Field label={t('roofShape')}>
          <SelectField value={roof.shape} options={options('roofShape', ROOF_SHAPES)} onChange={(v) => edit((m) => (m.roof.shape = v))} />
        </Field>
        <Field label={t('roofMaterial')}>
          <SelectField value={roof.material} options={options('roofMaterial', ROOF_MATERIALS)} onChange={(v) => edit((m) => (m.roof.material = v))} />
        </Field>
        <Field label={t('ridgeHeight')} hint={t('assistantEaveIsAt', { height: f.length(envelope.eaveHeightM) })}>
          <QuantityField quantity="length" value={flat ? envelope.eaveHeightM : envelope.ridgeHeightM} min={envelope.eaveHeightM} max={90} disabled={flat} onChange={(v) => v !== null && edit((m) => (m.envelope.ridgeHeightM = v))} />
        </Field>
      </FieldGrid>
      <StepActions>
        <ConfirmButton
          label={t('assistantConfirmRoof')}
          onConfirm={() => {
            edit((m) => {
              m.roof.confidence = 1
              resolveQuestions(m, { kind: 'ridge' }, t('answerRidge', { height: f.length(m.envelope.ridgeHeightM, 2) }))
            }, { atomic: true })
            onDone()
          }}
        />
      </StepActions>
    </>
  )
}

export function CeilingStep({ model, edit, onDone }: StepProps) {
  const t = useT('model')
  const options = useEnumOptions()
  const ceiling = model.roof.ceiling
  const grilles = ceiling.connection === 'grilles'
  const ready = !grilles || ceiling.grilleAreaM2 > 0
  return (
    <>
      <StepHeading title={t('ceiling')}>{t('assistantCeilingText')}</StepHeading>
      <FieldGrid>
        <Field label={t('ceilingHeight')}>
          <QuantityField quantity="length" value={ceiling.heightM} min={1.8} max={model.envelope.eaveHeightM} onChange={(v) => v !== null && edit((m) => (m.roof.ceiling.heightM = v))} />
        </Field>
        <Field label={t('grilleArea')}>
          <QuantityField quantity="area" value={ceiling.grilleAreaM2} min={0} max={500} disabled={!grilles} onChange={(v) => v !== null && edit((m) => (m.roof.ceiling.grilleAreaM2 = v))} />
        </Field>
        <Field label={t('ceilingConnection')} span={2}>
          <SelectField value={ceiling.connection} options={options('ceilingConnection', CEILING_CONNECTIONS)} onChange={(v) => edit((m) => (m.roof.ceiling.connection = v))} />
        </Field>
      </FieldGrid>
      <StepActions
        secondary={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              edit((m) => {
                m.roof.ceiling.exists = false
                resolveQuestions(m, { kind: 'ceiling' }, t('answerNoCeiling'))
              }, { atomic: true })
              onDone()
            }}
          >
            {t('assistantNoCeiling')}
          </Button>
        }
      >
        <ConfirmButton
          label={t('assistantConfirmCeiling')}
          blockedBy={!ready && t('assistantGrilleAreaFirst')}
          onConfirm={() => {
            edit((m) => resolveQuestions(m, { kind: 'ceiling' }, t('answerConfirmed')), { atomic: true })
            onDone()
          }}
        />
      </StepActions>
    </>
  )
}
