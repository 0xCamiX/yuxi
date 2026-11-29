// Pure operations on the openings of a model: create, duplicate, move, confirm.
// They mutate the draft they receive (the editor hands them a private copy).

import { wallLength, WALLS } from '@yuxi/ui/lib/geometry'
import type { BuildingModel, Opening, OpeningKind, PendingField, WallId } from '@yuxi/ui/lib/types'

export const OPENING_KINDS: OpeningKind[] = ['window', 'door', 'gate', 'louver', 'lattice']

/** Typical width, height and sill height of a new opening, in metres. */
const TYPICAL: Record<OpeningKind, [width: number, height: number, sill: number]> = {
  window: [1.5, 1.2, 1.1],
  door: [1.0, 2.1, 0],
  gate: [3.5, 3.5, 0],
  louver: [1.0, 0.5, 0.4],
  lattice: [1.0, 0.5, 2.0],
}

/** Ids follow the convention of the capture guide and the AI: V windows, P doors and gates, R louvers and lattices. */
const ID_PREFIX: Record<OpeningKind, string> = { window: 'V', door: 'P', gate: 'P', louver: 'R', lattice: 'R' }

const round = (value: number) => Math.round(value * 1000) / 1000

/** First free id with the given prefix: H1, H2… */
export function nextId(taken: { id: string }[], prefix: string): string {
  let n = 1
  while (taken.some((item) => item.id === `${prefix}${n}`)) n++
  return `${prefix}${n}`
}

/** Walls that can hold an opening. */
export function freeWalls(model: BuildingModel): WallId[] {
  return WALLS.filter((id) => !model.walls[id].partyWall)
}

/** A new opening of typical size, centred on the first free wall. Null when every wall is a party wall. */
export function createOpening(model: BuildingModel, kind: OpeningKind): Opening | null {
  const wall = freeWalls(model)[0]
  if (!wall) return null
  const [width, height, sill] = TYPICAL[kind]
  const length = wallLength(model, wall)
  const top = model.roof.ceiling.exists ? model.roof.ceiling.heightM : model.envelope.eaveHeightM
  return {
    id: nextId(model.openings, ID_PREFIX[kind]), kind, wall,
    positionM: round(length / 2), widthM: Math.min(width, length), heightM: Math.max(0.1, Math.min(height, round(top - sill))), sillHeightM: sill,
    openableFraction: kind === 'window' ? 0.5 : 1, insectScreen: false, securityBars: false,
    confidence: 1, photos: [], origin: 'advisor', note: '', pendingFields: [],
  }
}

/** Range the centre of an opening can take on its wall. */
export function positionRange(model: BuildingModel, opening: Opening): [min: number, max: number] {
  const half = opening.widthM / 2
  return [half, Math.max(wallLength(model, opening.wall) - half, half)]
}

export function clampPosition(model: BuildingModel, opening: Opening, position: number): number {
  const [min, max] = positionRange(model, opening)
  return round(Math.min(Math.max(position, min), max))
}

/** A copy placed beside the original (to its right when it fits, else to its left), entered by the advisor. */
export function duplicateOpening(model: BuildingModel, source: Opening): Opening {
  const length = wallLength(model, source.wall)
  const half = source.widthM / 2
  const shift = source.widthM + 0.2
  let position = source.positionM + shift
  if (position + half > length) position = source.positionM - shift
  if (position - half < 0) position = source.positionM
  return {
    ...structuredClone(source), id: nextId(model.openings, ID_PREFIX[source.kind]), positionM: round(position),
    confidence: 1, origin: 'advisor', photos: [], note: '', pendingFields: [],
  }
}

/** An AI estimate that still needs the advisor: low confidence or measurements it could not see. */
export function isUncertain(opening: Opening, threshold: number): boolean {
  return opening.origin === 'ai' && (opening.confidence < threshold || opening.pendingFields.length > 0)
}

/** The advisor vouches for the opening as it stands. */
export function confirmOpening(opening: Opening) {
  opening.origin = 'advisor'
  opening.confidence = 1
  opening.pendingFields = []
}

/** Sets a measurement the advisor typed; it stops being a pending typical value. */
export function setMeasure(opening: Opening, field: PendingField, value: number) {
  opening[field] = value
  if (opening.pendingFields.includes(field)) opening.pendingFields = opening.pendingFields.filter((pending) => pending !== field)
}

/** Moves the opening to another wall, keeping it inside. */
export function moveToWall(model: BuildingModel, opening: Opening, wall: WallId) {
  opening.wall = wall
  opening.positionM = clampPosition(model, opening, opening.positionM)
}
