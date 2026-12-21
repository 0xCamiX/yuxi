// Envelope and roof: the dimensions everything else hangs from, the roof that
// sets the stack height, and the ceiling that may cut the roof off from the
// room, with the grilles that let the air through it.

import { cn } from 'cn'
import { CopyIcon, PlusIcon, RotateCwIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Field, FieldGrid, IconButton, Notice, NumberField, QuantityField, Section, SelectField, Stat, SwitchField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { compassPoint } from '@yuxi/ui/lib/format'
import { maxHeight, pitchDegrees, volume } from '@yuxi/ui/lib/geometry'
import type { Ceiling, CeilingGrille } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { nextId } from '../openings'
import { CEILING_CONNECTIONS, RIDGE_AXES, ROOF_MATERIALS, ROOF_SHAPES, TONES, UNIT, useEnumOptions } from '../options'
import type { DerivedGeometry } from '../useModelDraft'
import { ElementFindings, ITEM_CARD, SELECTED_CARD, type TabProps } from './shared'

/** Side of a new grille: the usual ceiling tile (m). */
const GRILLE_SIDE_M = 0.6
/** Gap left beside the grille a copy is made from (m). */
const GRILLE_GAP_M = 0.3

const round = (value: number) => Math.round(value * 100) / 100
const grilleArea = (g: CeilingGrille) => Math.max(g.lengthM, 0) * Math.max(g.widthM, 0)
/** The typed total follows the drawn grilles, so whoever reads it sees the area that counts. */
function syncGrilleArea(ceiling: Ceiling) {
  if (ceiling.grilles.length > 0) ceiling.grilleAreaM2 = round(ceiling.grilles.reduce((sum, g) => sum + grilleArea(g), 0))
}

export function EnvelopeTab({ model, edit, findings, geometry, threshold, selection, onSelect }: TabProps & { geometry: DerivedGeometry | null; threshold: number; selection: string | null; onSelect: (id: string) => void }) {
  const t = useT('model')
  const te = useT('enums')
  const f = useUnits()
  const options = useEnumOptions()
  const { envelope, roof } = model
  const ceiling = roof.ceiling
  const grilles = ceiling.grilles
  const flat = roof.shape === 'flat'

  const updateGrille = (id: string, mutate: (g: CeilingGrille) => void) =>
    edit((m) => {
      const g = m.roof.ceiling.grilles.find((x) => x.id === id)
      if (!g) return
      mutate(g)
      syncGrilleArea(m.roof.ceiling)
    })
  /** A new grille: a copy beside `from`, or a ceiling tile at the next free spot of a regular pattern. */
  const addGrille = (from?: CeilingGrille) => {
    const id = nextId(grilles, 'C')
    edit((m) => {
      const c = m.roof.ceiling
      const { lengthM: planLength, widthM: planWidth } = m.envelope
      const [lengthM, widthM] = from ? [from.lengthM, from.widthM] : [Math.min(GRILLE_SIDE_M, planLength), Math.min(GRILLE_SIDE_M, planWidth)]
      const n = c.grilles.length
      const x = from ? from.xM + from.lengthM + GRILLE_GAP_M : (planLength * ((n % 4) + 1)) / 5
      const y = from ? from.yM : (planWidth * ((Math.floor(n / 4) % 3) + 1)) / 4
      // The whole grille stays inside the plan.
      const within = (value: number, side: number, plan: number) => round(Math.min(Math.max(value, side / 2), Math.max(plan - side / 2, side / 2)))
      c.grilles.push({ id, xM: within(x, lengthM, planLength), yM: within(y, widthM, planWidth), lengthM, widthM })
      c.connection = 'grilles'
      syncGrilleArea(c)
    }, { atomic: true })
    onSelect(id)
  }
  const removeGrille = (id: string) =>
    edit((m) => {
      const c = m.roof.ceiling
      c.grilles = c.grilles.filter((g) => g.id !== id)
      syncGrilleArea(c)
    }, { atomic: true })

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
              <span className="flex items-center gap-1">
                <span className="min-w-0 flex-1">
                  <SelectField value={roof.ridgeAxis} options={options('ridgeAxis', RIDGE_AXES)} disabled={flat} onChange={(v) => edit((m) => (m.roof.ridgeAxis = v))} />
                </span>
                {/* One press turns the roof a quarter: the ridge runs the other way. */}
                <IconButton
                  icon={RotateCwIcon}
                  label={t('turnRidge')}
                  disabled={flat}
                  onClick={() => edit((m) => (m.roof.ridgeAxis = m.roof.ridgeAxis === 'length' ? 'width' : 'length'), { atomic: true })}
                  data-testid="roof-turn-ridge"
                />
              </span>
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
              <Field label={t('grilleArea')} hint={grilles.length > 0 ? t('grilleAreaDrawn') : undefined}>
                <QuantityField quantity="area" value={ceiling.grilleAreaM2} min={0} max={500} disabled={ceiling.connection !== 'grilles' || grilles.length > 0} onChange={(v) => v !== null && edit((m) => (m.roof.ceiling.grilleAreaM2 = v))} />
              </Field>
              <Field label={t('ceilingConnection')} hint={t('ceilingConnectionHint')} span={2}>
                <SelectField value={ceiling.connection} options={options('ceilingConnection', CEILING_CONNECTIONS)} data-testid="ceiling-connection" onChange={(v) => edit((m) => (m.roof.ceiling.connection = v))} />
              </Field>
            </FieldGrid>
          )}
          {ceiling.exists && (
            <div className="flex flex-col gap-3" data-testid="ceiling-grilles">
              <div className="flex items-start gap-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-sm font-medium">{t('grilles')}</span>
                  <span className="text-xs leading-snug text-muted-foreground">{t('grillesText')}</span>
                </div>
                <Button variant="outline" size="sm" onClick={() => addGrille()} data-testid="grille-add">
                  <PlusIcon data-icon="inline-start" />
                  {t('grilleAdd')}
                </Button>
              </div>
              {grilles.length === 0 && ceiling.connection === 'grilles' && <p className="text-xs leading-snug text-muted-foreground">{t('grillesEmpty')}</p>}
              {grilles.length > 0 && ceiling.connection !== 'grilles' && <Notice tone="warning">{t('grillesNotCounted')}</Notice>}
              {grilles.map((grille) => (
                <div key={grille.id} className={cn(ITEM_CARD, selection === grille.id && SELECTED_CARD)} onFocusCapture={() => selection !== grille.id && onSelect(grille.id)} data-testid={`grille-${grille.id}`}>
                  <div className="flex items-center gap-1">
                    <span className="flex-1 truncate text-sm font-medium">{t('grilleName', { id: grille.id })}</span>
                    <span className="px-1 text-xs text-muted-foreground tabular-nums">{f.area(grilleArea(grille), 2)}</span>
                    <IconButton icon={CopyIcon} label={t('grilleDuplicate')} onClick={() => addGrille(grille)} />
                    <IconButton icon={Trash2Icon} label={t('grilleRemove')} className="text-destructive hover:text-destructive" onClick={() => removeGrille(grille.id)} />
                  </div>
                  <ElementFindings findings={findings} elements={[grille.id]} />
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">{t('grilleSize')}</span>
                    <FieldGrid>
                      <Field label={t('heatLength')}>
                        <QuantityField quantity="length" value={grille.lengthM} min={0.05} max={envelope.lengthM} onChange={(v) => v !== null && updateGrille(grille.id, (g) => (g.lengthM = v))} />
                      </Field>
                      <Field label={t('heatWidth')}>
                        <QuantityField quantity="length" value={grille.widthM} min={0.05} max={envelope.widthM} onChange={(v) => v !== null && updateGrille(grille.id, (g) => (g.widthM = v))} />
                      </Field>
                    </FieldGrid>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">{t('grillePosition')}</span>
                    <FieldGrid>
                      <Field label={t('positionX')}>
                        <QuantityField quantity="length" value={grille.xM} min={0} max={envelope.lengthM} onChange={(v) => v !== null && updateGrille(grille.id, (g) => (g.xM = v))} />
                      </Field>
                      <Field label={t('positionY')}>
                        <QuantityField quantity="length" value={grille.yM} min={0} max={envelope.widthM} onChange={(v) => v !== null && updateGrille(grille.id, (g) => (g.yM = v))} />
                      </Field>
                    </FieldGrid>
                  </div>
                </div>
              ))}
              {grilles.length > 0 && <p className="text-xs leading-snug text-muted-foreground">{t('grilleDragHint')}</p>}
            </div>
          )}
        </div>
      </Section>
    </>
  )
}
