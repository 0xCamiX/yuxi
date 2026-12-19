// The heat of a source, written in watts or kilowatts as the advisor prefers,
// and what a source releases when only its surface temperature is known.
// The model always keeps kilowatts.

import { create } from 'zustand'
import type { HeatSource } from './types'

export type HeatUnit = 'W' | 'kW'
export const HEAT_UNITS: HeatUnit[] = ['W', 'kW']
const KEY = 'yuxi.heatUnit'

function saved(): HeatUnit {
  try {
    return localStorage.getItem(KEY) === 'W' ? 'W' : 'kW'
  } catch {
    return 'kW'
  }
}

/** The unit picked last, kept on this computer and shared by every view. */
export const useHeatUnit = create<{ unit: HeatUnit; setUnit: (unit: HeatUnit) => void }>((set) => ({
  unit: saved(),
  setUnit: (unit) => {
    try {
      localStorage.setItem(KEY, unit)
    } catch {
      // Without storage the choice lasts while the page is open.
    }
    set({ unit })
  },
}))

/** Kilowatts in the unit shown. */
export const kwTo = (kw: number, unit: HeatUnit) => (unit === 'W' ? kw * 1000 : kw)
/** A value in the unit shown, back to kilowatts. */
export const toKw = (value: number, unit: HeatUnit) => (unit === 'W' ? value / 1000 : value)

/** Air around a hot surface, for the estimate below. */
const AMBIENT_C = 30
/** Convection plus radiation off a hot metal surface, W/m2K, as a rough mean. */
const SURFACE_H = 10

/**
 * What a source releases when only its surface temperature is known: its
 * exposed faces (top and sides) at a mean coefficient. Only for drawing; the
 * engine computes the real figure against the air of each scenario.
 */
export function estimatedKw(source: HeatSource): number | null {
  // Older models may lack either field: missing counts as unknown.
  if (source.powerKw != null) return source.powerKw
  if (source.surfaceTempC == null) return null
  const area = source.lengthM * source.widthM + 2 * source.heightM * (source.lengthM + source.widthM)
  return Math.max(0, (area * SURFACE_H * (source.surfaceTempC - AMBIENT_C)) / 1000)
}
