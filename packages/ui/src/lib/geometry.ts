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

/** Roof height above plan point (x, y). */
export function roofHeight(m: BuildingModel, x: number, y: number): number {
  const [span] = spanAndRidge(m)
  const s = m.roof.ridgeAxis === 'length' ? y : x
  const t = span > 0 ? Math.min(Math.max(s / span, 0), 1) : 0.5
  const f = m.roof.shape === 'flat' ? 0 : m.roof.shape === 'mono_pitch' ? t : m.roof.shape === 'gable' ? 1 - Math.abs(2 * t - 1) : 1 - (2 * t - 1) ** 2
  return m.envelope.eaveHeightM + rise(m) * f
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
  const k = m.roof.shape === 'flat' ? 0 : m.roof.shape === 'arched' ? 2 / 3 : 0.5
  const floor = m.envelope.lengthM * m.envelope.widthM
  const c = m.roof.ceiling
  if (c.exists && c.heightM > 0) return floor * Math.min(c.heightM, m.envelope.eaveHeightM)
  return floor * (m.envelope.eaveHeightM + k * rise(m))
}

export function pitchDegrees(m: BuildingModel): number {
  const [span] = spanAndRidge(m)
  if (span <= 0 || m.roof.shape === 'flat') return 0
  const run = m.roof.shape === 'mono_pitch' ? span : span / 2
  return (Math.atan(rise(m) / run) * 180) / Math.PI
}

/** Diameter taken for an installed supply fan whose size was not recorded (core: EXISTING_SUPPLY_DIAMETER_CM). */
export const EXISTING_SUPPLY_DIAMETER_CM = 60

/** Height the core takes for an installed supply fan whose place was not recorded (core: existing_supply_height). */
export function existingSupplyHeight(m: BuildingModel): number {
  const c = m.roof.ceiling
  const top = c.exists && c.heightM > 0 ? c.heightM : m.envelope.eaveHeightM
  return Math.min(2.5, top * 0.6)
}

/** Where each unit of an installed supply fan is: the recorded spots, and the rest spread along its wall (core: supply_spots). */
export function existingSupplySpots(m: BuildingModel, v: ExistingVentilation): WallSpot[] {
  const n = Math.max(0, Math.round(v.quantity))
  const length = wallLength(m, v.wall ?? 'A')
  const spots = (v.spots ?? []).slice(0, n).map((s) => ({ positionM: Math.min(Math.max(s.positionM, 0), length), heightM: Math.max(s.heightM, 0) }))
  const missing = n - spots.length
  for (let i = 0; i < missing; i++) spots.push({ positionM: (length * (i + 0.5)) / missing, heightM: existingSupplyHeight(m) })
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
  const s = m.roof.shape === 'mono_pitch' ? span - 0.8 : span / 2 + (m.roof.shape === 'gable' ? 0.7 : 0)
  return Array.from({ length: n }, (_, i) => {
    const t = (ridge * (i + 0.5)) / n
    return m.roof.ridgeAxis === 'length' ? [t, s] : [s, t]
  })
}
