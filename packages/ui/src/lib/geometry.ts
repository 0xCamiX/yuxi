// Building geometry on the UI side. Mirrors the functions of the core
// (crates/yuxi-core, domain/building) that the viewer needs on every frame.

import type { BuildingModel, ExistingVentilation, WallId, WallSpot } from './types'

export const WALLS: WallId[] = ['A', 'B', 'C', 'D']

/** Roof span (across the ridge) and ridge length. */
export function spanAndRidge(m: BuildingModel): [number, number] {
  return m.roof.ridgeAxis === 'length' ? [m.envelope.widthM, m.envelope.lengthM] : [m.envelope.lengthM, m.envelope.widthM]
}

function rise(m: BuildingModel): number {
  return m.roof.shape === 'flat' ? 0 : Math.max(m.envelope.ridgeHeightM - m.envelope.eaveHeightM, 0)
}

/** Three or four slopes: the ends of the ridge slope down too. */
export function isHipped(m: BuildingModel): boolean {
  return m.roof.shape === 'half_hip' || m.roof.shape === 'hip'
}

/** Where the ridge starts and ends along it (core: ridge_extent): a hipped end slopes over half the span. */
export function ridgeExtent(m: BuildingModel): [number, number] {
  const [span, ridge] = spanAndRidge(m)
  const end = Math.min(span / 2, ridge / 2)
  return m.roof.shape === 'hip' ? [end, ridge - end] : m.roof.shape === 'half_hip' ? [0, ridge - end] : [0, ridge]
}

/** Roof height above plan point (x, y). */
export function roofHeight(m: BuildingModel, x: number, y: number): number {
  const [span, ridge] = spanAndRidge(m)
  const [s, a] = m.roof.ridgeAxis === 'length' ? [y, x] : [x, y]
  const t = span > 0 ? Math.min(Math.max(s / span, 0), 1) : 0.5
  let f: number
  switch (m.roof.shape) {
    case 'flat': f = 0; break
    case 'mono_pitch': f = t; break
    case 'gable': f = 1 - Math.abs(2 * t - 1); break
    case 'arched': f = 1 - (2 * t - 1) ** 2; break
    case 'half_hip':
    case 'hip': {
      const end = Math.max(Math.min(span / 2, ridge / 2), 1e-9)
      const across = Math.min(Math.max((2 * Math.min(s, span - s)) / Math.max(span, 1e-9), 0), 1)
      const near = m.roof.shape === 'hip' ? Math.max(a / end, 0) : Infinity
      f = Math.min(across, Math.max((ridge - a) / end, 0), near, 1)
    }
  }
  return m.envelope.eaveHeightM + rise(m) * f
}

/** Ridge and hip lines in plan, to draw the roof seen from above. */
export function roofPlanLines(m: BuildingModel): [[number, number], [number, number]][] {
  if (m.roof.shape === 'flat') return []
  const [span, ridge] = spanAndRidge(m)
  const plan = (s: number, a: number): [number, number] => (m.roof.ridgeAxis === 'length' ? [a, s] : [s, a])
  if (m.roof.shape === 'mono_pitch') return [[plan(span, 0), plan(span, ridge)]]
  const [lo, hi] = ridgeExtent(m)
  const mid = span / 2
  const lines: [[number, number], [number, number]][] = [[plan(mid, lo), plan(mid, hi)]]
  if (isHipped(m)) lines.push([plan(0, ridge), plan(mid, hi)], [plan(span, ridge), plan(mid, hi)])
  if (m.roof.shape === 'hip') lines.push([plan(0, 0), plan(mid, lo)], [plan(span, 0), plan(mid, lo)])
  return lines
}

export function maxHeight(m: BuildingModel): number {
  return m.envelope.eaveHeightM + rise(m)
}

export function wallLength(m: BuildingModel, wall: WallId): number {
  return wall === 'A' || wall === 'C' ? m.envelope.lengthM : m.envelope.widthM
}

/** Plan point at `position` metres from the wall's left end, seen from outside. */
export function pointOnWall(m: BuildingModel, wall: WallId, position: number): [number, number] {
  const { lengthM: l, widthM: w } = m.envelope
  switch (wall) {
    case 'A': return [position, 0]
    case 'B': return [l, position]
    case 'C': return [l - position, w]
    case 'D': return [0, w - position]
  }
}

/** Outward normal of the wall in plan. */
export function wallNormal(wall: WallId): [number, number] {
  return ({ A: [0, -1], B: [1, 0], C: [0, 1], D: [-1, 0] } as const)[wall] as [number, number]
}

/** Plan vector pointing towards a compass bearing (degrees from north). */
export function bearingVector(bearingDeg: number, wallAAzimuthDeg: number): [number, number] {
  const d = ((bearingDeg - wallAAzimuthDeg) * Math.PI) / 180
  return [-Math.sin(d), -Math.cos(d)]
}

/** Ventilated volume: up to the ceiling when there is one. */
export function volume(m: BuildingModel): number {
  const floor = m.envelope.lengthM * m.envelope.widthM
  const c = m.roof.ceiling
  if (c.exists && c.heightM > 0) return floor * Math.min(c.heightM, m.envelope.eaveHeightM)
  if (isHipped(m)) {
    // Hipped ends hold less: the mean height over the plan, summed on a grid (core: total_volume).
    const n = 80
    let sum = 0
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) sum += roofHeight(m, (m.envelope.lengthM * (i + 0.5)) / n, (m.envelope.widthM * (j + 0.5)) / n)
    return (floor * sum) / (n * n)
  }
  const k = m.roof.shape === 'flat' ? 0 : m.roof.shape === 'arched' ? 2 / 3 : 0.5
  return floor * (m.envelope.eaveHeightM + k * rise(m))
}

export function pitchDegrees(m: BuildingModel): number {
  const [span, ridge] = spanAndRidge(m)
  if (span <= 0 || m.roof.shape === 'flat') return 0
  // A hipped roof: the steeper of the sides and the ends.
  const run = m.roof.shape === 'mono_pitch' ? span : isHipped(m) ? Math.min(span / 2, ridge / 2) : span / 2
  return (Math.atan(rise(m) / run) * 180) / Math.PI
}

/** Diameter taken for an installed fan whose size was not recorded (core: EXISTING_FAN_DIAMETER_CM). */
export const EXISTING_FAN_DIAMETER_CM = 60

/** The wall an installed fan is in; null when it is on the roof or nobody said where it is (core: fan_wall). */
export function fanWall(v: ExistingVentilation): WallId | null {
  return v.kind === 'supply_fan' || (v.kind === 'exhaust_fan' && !v.onRoof) ? v.wall : null
}

/** Whether it is on the roof at places of the plan: wind turbines, and exhaust fans mounted there. */
export function isOnRoof(v: ExistingVentilation): boolean {
  return v.kind === 'wind_turbine' || (v.kind === 'exhaust_fan' && !!v.onRoof)
}

/** Height the core takes for an installed fan whose place was not recorded (core: usual_height_m). */
function usualFanHeight(m: BuildingModel, v: ExistingVentilation): number {
  const c = m.roof.ceiling
  const top = c.exists && c.heightM > 0 ? c.heightM : m.envelope.eaveHeightM
  return v.kind === 'exhaust_fan' ? top * 0.8 : Math.min(2.5, top * 0.6)
}

/** Where each unit of an installed fan is on its wall: the recorded spots, and the rest spread along it (core: wall_spots). */
export function existingWallSpots(m: BuildingModel, v: ExistingVentilation): WallSpot[] {
  const n = Math.max(0, Math.round(v.quantity))
  const length = wallLength(m, v.wall ?? 'A')
  const spots = (v.spots ?? []).slice(0, n).map((s) => ({ positionM: Math.min(Math.max(s.positionM, 0), length), heightM: Math.max(s.heightM, 0) }))
  const missing = n - spots.length
  for (let i = 0; i < missing; i++) spots.push({ positionM: (length * (i + 0.5)) / missing, heightM: usualFanHeight(m, v) })
  return spots
}

/** Lowest and highest centre a wall fan of `diameterCm` can take: over the floor, under the eave (or the ceiling when there is one). */
export function fanHeightRange(m: BuildingModel, diameterCm: number): [number, number] {
  const c = m.roof.ceiling
  const top = c.exists && c.heightM > 0 ? Math.min(c.heightM, m.envelope.eaveHeightM) : m.envelope.eaveHeightM
  const low = diameterCm / 200 + 0.1
  return [low, Math.max(low, top - diameterCm / 200 - 0.1)]
}

/** Top of a wall at `position` metres from its left end: the eave, or the roof above it on a gable end. */
export function wallTop(m: BuildingModel, wall: WallId, position: number): number {
  const [x, y] = pointOnWall(m, wall, position)
  return roofHeight(m, x, y)
}

/** Even spread along the ridge, to draw what already exists on the roof. */
export function spreadAlongRidge(m: BuildingModel, n: number): [number, number][] {
  const [span, ridge] = spanAndRidge(m)
  const s = m.roof.shape === 'mono_pitch' ? span - 0.8 : span / 2 + (m.roof.shape === 'gable' || isHipped(m) ? 0.7 : 0)
  // A hipped roof is high only between the ends of its ridge.
  const [lo, hi] = isHipped(m) ? ridgeExtent(m) : [0, ridge]
  return Array.from({ length: n }, (_, i) => {
    const t = lo + ((hi - lo) * (i + 0.5)) / n
    return m.roof.ridgeAxis === 'length' ? [t, s] : [s, t]
  })
}

/** Where each unit on the roof is, in plan: the recorded places, and the rest spread along the ridge (core: roof_positions). */
export function existingRoofSpots(m: BuildingModel, v: ExistingVentilation): [number, number][] {
  const n = Math.max(0, Math.round(v.quantity))
  const { lengthM, widthM } = m.envelope
  const spots = (v.roofSpots ?? []).slice(0, n).map(([x, y]): [number, number] => [Math.min(Math.max(x, 0), lengthM), Math.min(Math.max(y, 0), widthM)])
  return [...spots, ...spreadAlongRidge(m, n - spots.length)]
}
