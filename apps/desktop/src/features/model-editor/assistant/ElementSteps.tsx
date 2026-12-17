// Steps of the assistant about one element: a heat source without its power,
// existing ventilation without its size, or a question only the advisor can answer.

import { useState } from 'react'
import { Textarea } from '@yuxi/ui/components/ui/textarea'
import { Field, FieldGrid, NumberField, Pill, QuantityField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { ExistingVentilation, HeatSource, Question } from '@yuxi/ui/lib/types'
import { UNIT } from '../options'
import { SupportingPhotos } from '../photos'
import { resolveQuestions, useQuestionText } from '../questions'
import { ConfirmButton, RemoveButton, StepActions, StepHeading, type StepProps } from './parts'
import { ventSizeMissing } from './tasks'

export function HeatStep({ source, model, edit, photos, onDone }: StepProps & { source: HeatSource }) {
  const t = useT('model')
  const update = (mutate: (h: HeatSource) => void) =>
    edit((m) => {
      const h = m.heatSources.find((x) => x.id === source.id)
      if (h) mutate(h)
    })
  return (
    <>
      <StepHeading title={t('assistantHeatTitle', { name: source.description || source.id })}>{t('assistantHeatText')}</StepHeading>
      <SupportingPhotos labels={source.photos} photos={photos} />
      <FieldGrid columns={3}>
        <Field label={source.powerKw === null ? t('fieldMissing', { name: t('heatToAir') }) : t('heatToAir')}>
          <NumberField optional value={source.powerKw} min={0} max={5000} unit={UNIT.power} placeholder={t('assistantExample', { value: '5' })} onChange={(v) => update((h) => (h.powerKw = v))} />
        </Field>
        <Field label={t('positionAlongLength')} hint={t('fromWallD')}>
          <QuantityField quantity="length" optional value={source.xM} min={0} max={model.envelope.lengthM} onChange={(v) => update((h) => (h.xM = v))} />
        </Field>
        <Field label={t('positionAcrossWidth')} hint={t('fromFacadeA')}>
          <QuantityField quantity="length" optional value={source.yM} min={0} max={model.envelope.widthM} onChange={(v) => update((h) => (h.yM = v))} />
        </Field>
      </FieldGrid>
      <StepActions
        secondary={
          <RemoveButton
            label={t('assistantHeatRemove')}
            onRemove={() => {
              edit((m) => void (m.heatSources = m.heatSources.filter((h) => h.id !== source.id)), { atomic: true })
              onDone()
            }}
          />
        }
      >
        <ConfirmButton
          label={t('assistantConfirm')}
          blockedBy={source.powerKw === null && t('assistantPowerFirst')}
          onConfirm={() => {
            edit((m) => {
              const h = m.heatSources.find((x) => x.id === source.id)
              if (!h) return
              h.origin = 'advisor'
              h.confidence = 1
              resolveQuestions(m, { kind: 'heat', id: source.id }, t('answerPowerRecorded'))
            }, { atomic: true })
            onDone()
          }}
        />
      </StepActions>
    </>
  )
}

export function VentStep({ item, edit, photos, onDone }: StepProps & { item: ExistingVentilation }) {
  const t = useT('model')
  const te = useT('enums')
  const update = (mutate: (v: ExistingVentilation) => void, atomic = false) =>
    edit((m) => {
      const v = m.existingVentilation.find((x) => x.id === item.id)
      if (v) mutate(v)
    }, { atomic })
  const missing = (name: string) => (ventSizeMissing(item) ? t('fieldMissing', { name }) : name)
  return (
    <>
      <StepHeading title={t('assistantVentTitle', { kind: te.dyn(`existingVent.${item.kind}`), quantity: item.quantity })}>{t('assistantVentText')}</StepHeading>
      {item.description && <p className="text-sm leading-snug">{item.description}</p>}
      <SupportingPhotos labels={item.photos} photos={photos} />
      <FieldGrid>
        <Field label={t('quantity')}>
          <NumberField value={item.quantity} min={1} max={500} decimals={0} onChange={(n) => n !== null && update((v) => (v.quantity = Math.round(n)))} />
        </Field>
        {item.kind === 'wind_turbine' && (
          <Field label={missing(t('throat'))}>
            <NumberField optional value={item.throatCm} min={5} max={200} decimals={0} unit={UNIT.throat} onChange={(n) => update((v) => (v.throatCm = n))} />
          </Field>
        )}
        {item.kind === 'roof_opening' && (
          <Field label={missing(t('freeAreaPerUnit'))}>
            <QuantityField quantity="area" optional value={item.areaM2} min={0.01} max={500} onChange={(n) => update((v) => (v.areaM2 = n))} />
          </Field>
        )}
        {(item.kind === 'exhaust_fan' || item.kind === 'supply_fan') && (
          <Field label={missing(t('flowPerUnit'))}>
            <QuantityField quantity="flow" optional value={item.flowM3h} min={1} max={500000} decimals={0} onChange={(n) => update((v) => (v.flowM3h = n))} />
          </Field>
        )}
      </FieldGrid>
      <StepActions
        secondary={
          <RemoveButton
            label={t('assistantVentRemove')}
            onRemove={() => {
              edit((m) => void (m.existingVentilation = m.existingVentilation.filter((v) => v.id !== item.id)), { atomic: true })
              onDone()
            }}
          />
        }
      >
        <ConfirmButton
          label={t('assistantConfirm')}
          blockedBy={ventSizeMissing(item) && t('assistantSizeFirst')}
          onConfirm={() => {
            update((v) => {
              v.origin = 'advisor'
              v.confidence = 1
            }, true)
            onDone()
          }}
        />
      </StepActions>
    </>
  )
}

export function QuestionStep({ question, edit, onDone }: StepProps & { question: Question }) {
  const t = useT('model')
  const text = useQuestionText()
  const [answer, setAnswer] = useState(question.answer)
  return (
    <>
      <StepHeading title={text(question)} badge={question.critical && !question.resolved ? <Pill tone="danger">{t('blocksSimulation')}</Pill> : undefined} />
      <Textarea value={answer} rows={3} autoFocus placeholder={t('answerPlaceholder')} aria-label={t('answerPlaceholder')} onChange={(e) => setAnswer(e.target.value)} />
      <p className="text-xs leading-snug text-muted-foreground">{t('assistantQuestionHint')}</p>
      <StepActions>
        <ConfirmButton
          label={t('assistantSaveAnswer')}
          blockedBy={!answer.trim() && t('assistantAnswerFirst')}
          onConfirm={() => {
            edit((m) => {
              const q = m.questions.find((x) => x.id === question.id)
              if (!q) return
              q.answer = answer.trim()
              q.resolved = true
            }, { atomic: true })
            onDone()
          }}
        />
      </StepActions>
    </>
  )
}
