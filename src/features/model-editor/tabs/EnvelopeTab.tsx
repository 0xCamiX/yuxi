// Envelope and roof: the dimensions everything else hangs from, the roof that
// sets the stack height, and the ceiling that may cut the roof off from the room.

import { Button } from '@/components/ui/button'
import { Field, FieldGrid, Notice, NumberField, QuantityField, Section, SelectField, Stat, SwitchField } from '@/components/fields'
import { useT } from '@/i18n'
import { compassPoint } from '@/lib/format'
import { maxHeight, pitchDegrees, volume } from '@/lib/geometry'
import { useUnits } from '@/lib/units'
import { CEILING_CONNECTIONS, RIDGE_AXES, ROOF_MATERIALS, ROOF_SHAPES, TONES, UNIT, useEnumOptions } from '../options'
import type { DerivedGeometry } from '../useModelDraft'
import { ElementFindings, type TabProps } from './shared'

export function EnvelopeTab({ model, edit, findings, geometry, threshold }: TabProps & { geometry: DerivedGeometry | null; threshold: number }) {
  const t = useT('model')
  const te = useT('enums')
  const f = useUnits()
  const options = useEnumOptions()
  const { envelope, roof } = model
  const ceiling = roof.ceiling
  const flat = roof.shape === 'flat'

  return (
    <>
      <ElementFindings findings={findings} elements={['envelope', 'roof']} />
      <Section title={t('dimensions')}>
        <FieldGrid>
          <Field label={t('lengthWalls')}>
            <QuantityField quantity="length" value={envelope.lengthM} min={0.5} max={500} onChange={(v) => v !== null && edit((m) => (m.envelope.lengthM = v))} />
          </Field>
          <Field label={t('widthWalls')}>
            <QuantityField quantity="length" value={envelope.widthM} min={0.5} max={500} onChange={(v) => v !== null && edit((m) => (m.envelope.widthM = v))} />
          </Field>
          <Field label={t('eaveHeight')}>
            <QuantityField
              quantity="length"
              value={envelope.eaveHeightM}
              min={1.8}
              max={60}
              onChange={(v) =>
                v !== null &&
                edit((m) => {
                  m.envelope.eaveHeightM = v
                  m.envelope.ridgeHeightM = Math.max(m.envelope.ridgeHeightM, v)
                })
              }
            />
          </Field>
          <Field label={t('ridgeHeight')} hint={flat ? t('ridgeFlatHint') : undefined}>
            <QuantityField quantity="length" value={flat ? envelope.eaveHeightM : envelope.ridgeHeightM} min={envelope.eaveHeightM} max={90} disabled={flat} onChange={(v) => v !== null && edit((m) => (m.envelope.ridgeHeightM = v))} />
          </Field>
          <Field label={t('facadeBearing')} hint={t('bearingHint', { compass: te.dyn(`compass.${compassPoint(envelope.wallAAzimuthDeg)}`) })} span={2}>
            <NumberField value={envelope.wallAAzimuthDeg} min={0} max={359.9} decimals={0} unit={UNIT.degrees} onChange={(v) => v !== null && edit((m) => (m.envelope.wallAAzimuthDeg = v))} />
          </Field>
        </FieldGrid>
      </Section>

      <div className="grid grid-cols-2 gap-2" data-testid="model-geometry">
        <Stat label={t('volume')} value={f.num(f.toUser.volume(geometry?.volumeM3 ?? volume(model)), 0)} unit={f.symbol.volume} hint={ceiling.exists ? t('volumeToCeiling') : t('volumeUnderRoof')} />
        <Stat label={t('roofArea')} value={geometry ? f.num(f.toUser.area(geometry.roofAreaM2), 0) : '—'} unit={f.symbol.area} />
        <Stat label={t('pitch')} value={f.num(geometry?.pitchDeg ?? pitchDegrees(model), 1)} unit={UNIT.degrees} />
        <Stat label={t('maxHeight')} value={f.num(f.toUser.length(geometry?.maxHeightM ?? maxHeight(model)), 2)} unit={f.symbol.length} />
      </div>

      <Section title={t('roof')}>
        <div className="flex flex-col gap-3">
          {roof.confidence < threshold && (
            <Notice
              tone="warning"
              action={
                <Button variant="outline" size="sm" onClick={() => edit((m) => (m.roof.confidence = 1), { atomic: true })}>
                  {t('markConfirmed')}
                </Button>
              }
            >
              {t('roofUnsure')}
            </Notice>
          )}
          <FieldGrid>
            <Field label={t('roofShape')}>
              <SelectField value={roof.shape} options={options('roofShape', ROOF_SHAPES)} onChange={(v) => edit((m) => (m.roof.shape = v))} />
            </Field>
            <Field label={t('ridge')}>
              <SelectField value={roof.ridgeAxis} options={options('ridgeAxis', RIDGE_AXES)} disabled={flat} onChange={(v) => edit((m) => (m.roof.ridgeAxis = v))} />
            </Field>
            <Field label={t('roofMaterial')}>
              <SelectField value={roof.material} options={options('roofMaterial', ROOF_MATERIALS)} onChange={(v) => edit((m) => (m.roof.material = v))} />
            </Field>
            <Field label={t('tone')} hint={t('toneHint')}>
              <SelectField value={roof.tone} options={options('tone', TONES)} onChange={(v) => edit((m) => (m.roof.tone = v))} />
            </Field>
          </FieldGrid>
          <SwitchField checked={roof.insulated} label={t('insulated')} onChange={(v) => edit((m) => (m.roof.insulated = v))} />
        </div>
      </Section>

      <Section title={t('ceiling')} description={t('ceilingText')} collapsible defaultOpen={ceiling.exists}>
        <div className="flex flex-col gap-3">
          <SwitchField
            checked={ceiling.exists}
            label={t('hasCeiling')}
            onChange={(v) =>
              edit((m) => {
                const c = m.roof.ceiling
                c.exists = v
                if (v && c.heightM <= 0) c.heightM = Math.min(m.envelope.eaveHeightM, Math.max(2.4, m.envelope.eaveHeightM - 0.5))
              }, { atomic: true })
            }
          />
          {ceiling.exists && (
            <FieldGrid>
              <Field label={t('ceilingHeight')}>
                <QuantityField quantity="length" value={ceiling.heightM} min={1.8} max={envelope.eaveHeightM} onChange={(v) => v !== null && edit((m) => (m.roof.ceiling.heightM = v))} />
              </Field>
              <Field label={t('grilleArea')}>
                <QuantityField quantity="area" value={ceiling.grilleAreaM2} min={0} max={500} disabled={ceiling.connection !== 'grilles'} onChange={(v) => v !== null && edit((m) => (m.roof.ceiling.grilleAreaM2 = v))} />
              </Field>
              <Field label={t('ceilingConnection')} hint={t('ceilingConnectionHint')} span={2}>
                <SelectField value={ceiling.connection} options={options('ceilingConnection', CEILING_CONNECTIONS)} onChange={(v) => edit((m) => (m.roof.ceiling.connection = v))} />
              </Field>
            </FieldGrid>
          )}
        </div>
      </Section>
    </>
  )
}
