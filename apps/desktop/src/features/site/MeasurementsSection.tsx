import { Button } from '@yuxi/ui/components/ui/button'
import { Field, FieldGrid, Notice, QuantityField, Section, TextField } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { BuildingModel, Project } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { useWorkspaceNav } from '@/features/workspace/navigation'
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

/** Less than this apart, in metres, two measures are the same one rounded. */
const SAME_M = 0.05

/**
 * Once the model exists it is the one simulated: these measurements only gave
 * it its scale. Says so, and which ones no longer match.
 */
function ModelNotice({ measurements, envelope }: { measurements: Project['measurements']; envelope: BuildingModel['envelope'] }) {
  const t = useT('site')
  const f = useUnits()
  const goTo = useWorkspaceNav((s) => s.goTo)
  const different = [
    { name: t('length'), visit: measurements.lengthM, model: envelope.lengthM },
    { name: t('width'), visit: measurements.widthM, model: envelope.widthM },
    { name: t('eaveHeight'), visit: measurements.eaveHeightM, model: envelope.eaveHeightM },
  ].filter((m) => m.visit !== null && Math.abs(m.visit - m.model) > SAME_M)
  if (different.length === 0) return <p className="text-xs leading-snug text-muted-foreground" data-testid="measurements-match">{t('modelRules')}</p>
  return (
    <Notice
      tone="warning"
      title={t('modelDiffers')}
      action={
        <Button size="sm" variant="outline" onClick={() => goTo('model')}>
          {t('goToModel')}
        </Button>
      }
    >
      <ul className="tabular-nums" data-testid="measurements-differ">
        {different.map((m) => (
          <li key={m.name}>{t('modelDiffersLine', { name: m.name, visit: f.length(m.visit, 2), model: f.length(m.model, 2) })}</li>
        ))}
      </ul>
      <p className="mt-1">{t('modelDiffersText')}</p>
    </Notice>
  )
}

export function MeasurementsSection({ project, change, envelope }: SectionProps & {
  /** Size of the building in the 3D model; `null` until there is one. */
  envelope: BuildingModel['envelope'] | null
}) {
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
      {envelope && (
        <div className="mt-3">
          <ModelNotice measurements={m} envelope={envelope} />
        </div>
      )}
    </Section>
  )
}
