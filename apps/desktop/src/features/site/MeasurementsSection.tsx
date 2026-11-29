import { Field, FieldGrid, QuantityField, Section, TextField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { useUnits } from '@yuxi/ui/lib/units'
import type { SectionProps } from './section-props'

/** Plan sketch with the wall naming the whole product uses. */
function WallDiagram({ lengthM, widthM }: { lengthM: number | null; widthM: number | null }) {
  const t = useT('site')
  const f = useUnits()
  return (
    <svg viewBox="0 0 240 150" role="img" aria-label={t('diagramLabel')} className="w-full max-w-60 shrink-0 self-center">
      <rect x="50" y="30" width="140" height="80" strokeWidth="2" className="fill-muted/50 stroke-muted-foreground" />
      <g textAnchor="middle" className="fill-foreground text-[12px] font-semibold">
        <text x="120" y="126">{t('diagramMainFacade')}</text>
        <text x="204" y="74">B</text>
        <text x="120" y="24">C</text>
        <text x="36" y="74">D</text>
      </g>
      <g textAnchor="middle" className="fill-muted-foreground text-[10.5px]">
        <text x="120" y="68">{t('diagramLength', { value: lengthM ? f.length(lengthM, 1) : t('diagramLengthWalls') })}</text>
        <text x="120" y="84">{t('diagramWidth', { value: widthM ? f.length(widthM, 1) : t('diagramWidthWalls') })}</text>
        <text x="120" y="144">{t('diagramViewer')}</text>
      </g>
    </svg>
  )
}

export function MeasurementsSection({ project, change }: SectionProps) {
  const t = useT('site')
  const m = project.measurements
  return (
    <Section title={t('measurementsSection')} description={t('measurementsDescription')}>
      <div className="flex flex-col gap-4 sm:flex-row" data-testid="site-measurements">
        <FieldGrid columns={2} className="min-w-0 flex-1">
          <Field label={t('length')}>
            <QuantityField quantity="length" value={m.lengthM} optional min={0.5} max={500} onChange={(v) => change((p) => void (p.measurements.lengthM = v))} />
          </Field>
          <Field label={t('width')}>
            <QuantityField quantity="length" value={m.widthM} optional min={0.5} max={500} onChange={(v) => change((p) => void (p.measurements.widthM = v))} />
          </Field>
          <Field label={t('eaveHeight')} hint={t('eaveHeightHint')}>
            <QuantityField quantity="length" value={m.eaveHeightM} optional min={1.8} max={60} onChange={(v) => change((p) => void (p.measurements.eaveHeightM = v))} />
          </Field>
          <span aria-hidden className="hidden sm:block" />
          <Field label={t('reference')} hint={t('referenceHint')}>
            <TextField value={m.referenceDescription} placeholder={t('referencePlaceholder')} onChange={(v) => change((p) => void (p.measurements.referenceDescription = v))} />
          </Field>
          <Field label={t('referenceLength')}>
            <QuantityField quantity="length" value={m.referenceLengthM} optional min={0.05} max={100} onChange={(v) => change((p) => void (p.measurements.referenceLengthM = v))} />
          </Field>
        </FieldGrid>
        <WallDiagram lengthM={m.lengthM} widthM={m.widthM} />
      </div>
    </Section>
  )
}
