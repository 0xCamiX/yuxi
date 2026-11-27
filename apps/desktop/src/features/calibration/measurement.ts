// Form state of a field reading and the checks before it is sent to the core.

import type { EvaluatedMeasurement, Measurement } from '@yuxi/ui/lib/types'

/** Range the core clamps the correction factor to when a calibration is applied. */
export const FACTOR_MIN = 0.2
export const FACTOR_MAX = 3

/** A reading being typed: numbers start empty and are required on save. */
export interface MeasurementDraft {
  id: string
  modelId: string
  date: string
  site: string
  throatSpeedMs: number | null
  pointsMeasured: number | null
  windMs: number | null
  indoorTempC: number | null
  outdoorTempC: number | null
  stackHeightM: number | null
  altitudeM: number | null
  inletAreaM2: number | null
  note: string
}

export type RequiredField = 'date' | 'site' | 'throatSpeedMs' | 'pointsMeasured' | 'windMs' | 'indoorTempC' | 'outdoorTempC' | 'stackHeightM' | 'altitudeM'

function today(): string {
  const d = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

export function emptyDraft(modelId: string): MeasurementDraft {
  return { id: '', modelId, date: today(), site: '', throatSpeedMs: null, pointsMeasured: 5, windMs: null, indoorTempC: null, outdoorTempC: null, stackHeightM: null, altitudeM: null, inletAreaM2: null, note: '' }
}

export function draftOf(m: Measurement): MeasurementDraft {
  const { recordedBy: _recordedBy, ...rest } = m
  return rest
}

/** Keeps the site data for the next reading: several are usually taken in a row. */
export function nextReading(d: MeasurementDraft): MeasurementDraft {
  return { ...d, id: '', throatSpeedMs: null, windMs: null, indoorTempC: null, outdoorTempC: null, note: '' }
}

export function missingFields(d: MeasurementDraft): Set<RequiredField> {
  const missing = new Set<RequiredField>()
  if (!d.date) missing.add('date')
  if (!d.site.trim()) missing.add('site')
  if (!(d.throatSpeedMs !== null && d.throatSpeedMs > 0)) missing.add('throatSpeedMs')
  for (const field of ['pointsMeasured', 'windMs', 'indoorTempC', 'outdoorTempC', 'stackHeightM', 'altitudeM'] as const) {
    if (d[field] === null) missing.add(field)
  }
  return missing
}

/** The reading as the core expects it, or `null` while something is missing. `recordedBy` is set by the core. */
export function toMeasurement(d: MeasurementDraft): Measurement | null {
  const { throatSpeedMs, pointsMeasured, windMs, indoorTempC, outdoorTempC, stackHeightM, altitudeM } = d
  if (missingFields(d).size > 0 || throatSpeedMs === null || pointsMeasured === null || windMs === null || indoorTempC === null || outdoorTempC === null || stackHeightM === null || altitudeM === null) return null
  return {
    id: d.id,
    modelId: d.modelId,
    date: d.date,
    site: d.site.trim(),
    throatSpeedMs,
    pointsMeasured: Math.max(1, Math.round(pointsMeasured)),
    windMs,
    indoorTempC,
    outdoorTempC,
    stackHeightM,
    altitudeM,
    inletAreaM2: d.inletAreaM2 !== null && d.inletAreaM2 > 0 ? d.inletAreaM2 : null,
    note: d.note.trim(),
    recordedBy: '',
  }
}

/** A reading enters the median only when the model predicts some flow for its conditions. */
export const isUseful = (e: EvaluatedMeasurement): boolean => e.ratio !== null && Number.isFinite(e.ratio) && e.ratio > 0
