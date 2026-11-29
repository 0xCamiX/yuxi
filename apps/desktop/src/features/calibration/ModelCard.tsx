// Calibration of one turbine model: current and suggested factor, measured
// against simulated flow, and the readings behind them.

import { useState } from 'react'
import { GaugeIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@yuxi/ui/components/ui/table'
import { EmptyState, IconButton, Notice, Pill, Section, Stat, Tip } from '@yuxi/ui/components/fields'
import { useLocale, useT } from '@yuxi/ui/i18n'
import { formatDate } from '@yuxi/ui/lib/format'
import type { EvaluatedMeasurement, ModelCalibration } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { CalibrationScatter } from './CalibrationScatter'
import { FACTOR_MAX, FACTOR_MIN, isUseful } from './measurement'

export interface ModelCardProps {
  model: ModelCalibration
  busy: boolean
  onAdd: (modelId: string) => void
  onEdit: (reading: EvaluatedMeasurement) => void
  onDelete: (reading: EvaluatedMeasurement) => void
  onApply: (model: ModelCalibration, factor: number) => void
}

export function ModelCard({ model, busy, onAdd, onEdit, onDelete, onApply }: ModelCardProps) {
  const t = useT('calibration')
  const f = useUnits()
  const [activeId, setActiveId] = useState<string | null>(null)
  const readings = model.measurements
  const useful = readings.filter(isUseful).length
  const suggested = model.suggestedFactor
  const differs = suggested !== null && Math.abs(suggested - model.currentFactor) >= 0.005
  // The core clamps the suggestion to the accepted range: a value on the edge was probably cut.
  const atLimit = suggested !== null && (suggested <= FACTOR_MIN || suggested >= FACTOR_MAX)
  const blocked = suggested === null ? t('applyNeedsReadings') : !differs ? t('applyUpToDate') : null
  const count = (n: number) => t.n('readings', n, { count: f.num(n) })

  const apply = (
    <Button size="sm" disabled={blocked !== null || busy} onClick={() => suggested !== null && onApply(model, suggested)} data-testid={`calibration-apply-${model.modelId}`}>
      {t('applySuggested')}
    </Button>
  )

  return (
    <Section
      title={model.name}
      description={readings.length === 0 ? t('noReadingsYet') : t('readingsSummary', { readings: count(readings.length), useful: f.num(useful) })}
      actions={
        <>
          {suggested !== null && <Pill tone={differs ? 'warning' : 'success'}>{differs ? t('factorPending') : t('factorUpToDate')}</Pill>}
          <IconButton icon={PlusIcon} label={t('addReadingFor', { name: model.name })} variant="outline" onClick={() => onAdd(model.modelId)} />
          {blocked !== null ? (
            // A disabled button shows no tooltip, so the reason hangs from a focusable wrapper.
            <Tip label={blocked}>
              <span tabIndex={0} className="inline-flex rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                {apply}
              </span>
            </Tip>
          ) : (
            apply
          )}
        </>
      }
    >
      {readings.length === 0 ? (
        <EmptyState icon={GaugeIcon} title={t('noReadingsTitle')} description={t('noReadingsText')} className="py-6">
          <Button variant="outline" size="sm" onClick={() => onAdd(model.modelId)}>
            <PlusIcon />
            {t('addReading')}
          </Button>
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-3">
                <Stat label={t('currentFactor')} value={f.num(model.currentFactor, 2)} hint={t('currentFactorHint')} />
                <Stat label={t('suggestedFactor')} value={f.num(suggested, 2)} hint={suggested === null ? t('suggestedMissing') : t('suggestedMedian', { readings: count(useful) })} tone={differs ? 'warning' : 'neutral'} />
              </div>
              {atLimit && <Notice tone="warning">{t('factorAtLimit', { min: f.num(FACTOR_MIN, 1), max: f.num(FACTOR_MAX, 0) })}</Notice>}
              {suggested === null && <Notice tone="neutral">{t('ratioUnavailable')}</Notice>}
            </div>
            <CalibrationScatter readings={readings} activeId={activeId} onActive={setActiveId} />
          </div>
          <ReadingsTable readings={readings} busy={busy} activeId={activeId} onActive={setActiveId} onEdit={onEdit} onDelete={onDelete} />
        </div>
      )}
    </Section>
  )
}

function ReadingsTable({ readings, busy, activeId, onActive, onEdit, onDelete }: {
  readings: EvaluatedMeasurement[]
  busy: boolean
  activeId: string | null
  onActive: (id: string | null) => void
  onEdit: (reading: EvaluatedMeasurement) => void
  onDelete: (reading: EvaluatedMeasurement) => void
}) {
  const t = useT('calibration')
  const tc = useT('common')
  const f = useUnits()
  const locale = useLocale()
  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-3">{tc('date')}</TableHead>
            <TableHead>{t('site')}</TableHead>
            <TableHead className="text-right">{t('colThroat')}</TableHead>
            <TableHead className="text-right">{t('colWind')}</TableHead>
            <TableHead className="text-right">{t('colIndoor')}</TableHead>
            <TableHead className="text-right">{t('colOutdoor')}</TableHead>
            <TableHead className="text-right">{t('colMeasured')}</TableHead>
            <TableHead className="text-right">{t('colSimulated')}</TableHead>
            <TableHead className="text-right">{t('colRatio')}</TableHead>
            <TableHead className="w-16 pr-3" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {readings.map((reading) => {
            const m = reading.measurement
            const detail = [
              t.n('points', m.pointsMeasured, { count: f.num(m.pointsMeasured) }),
              t('detailStack', { height: f.num(m.stackHeightM, 1) }),
              t('detailAltitude', { altitude: f.num(m.altitudeM) }),
              m.inletAreaM2 !== null && t('detailInlets', { area: f.num(m.inletAreaM2, 2) }),
              m.recordedBy && t('detailRecordedBy', { name: m.recordedBy }),
            ].filter(Boolean)
            return (
              <TableRow key={m.id} data-state={m.id === activeId ? 'selected' : undefined} onPointerEnter={() => onActive(m.id)} onPointerLeave={() => onActive(null)}>
                <TableCell className="pl-3 align-top">{formatDate(m.date, locale)}</TableCell>
                <TableCell className="min-w-56 align-top whitespace-normal">
                  {m.site}
                  <div className="text-xs text-muted-foreground">{detail.join(' · ')}</div>
                  {m.note && <div className="text-xs text-muted-foreground">{m.note}</div>}
                </TableCell>
                <TableCell className="text-right align-top tabular-nums">{f.num(m.throatSpeedMs, 2)}</TableCell>
                <TableCell className="text-right align-top tabular-nums">{f.num(m.windMs, 1)}</TableCell>
                <TableCell className="text-right align-top tabular-nums">{f.num(m.indoorTempC, 1)}</TableCell>
                <TableCell className="text-right align-top tabular-nums">{f.num(m.outdoorTempC, 1)}</TableCell>
                <TableCell className="text-right align-top tabular-nums">{f.num(reading.measuredFlowM3h)}</TableCell>
                <TableCell className="text-right align-top tabular-nums">{f.num(reading.simulatedFlowM3h)}</TableCell>
                <TableCell className="text-right align-top font-medium tabular-nums" title={reading.ratio === null ? t('ratioNullHint') : undefined}>
                  {f.num(reading.ratio, 2)}
                </TableCell>
                <TableCell className="pr-3 align-top">
                  <div className="flex justify-end gap-0.5">
                    <IconButton icon={PencilIcon} label={t('editReading')} disabled={busy} onClick={() => onEdit(reading)} />
                    <IconButton icon={Trash2Icon} label={t('deleteReading')} disabled={busy} onClick={() => onDelete(reading)} />
                  </div>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
