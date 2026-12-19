// Tidies turbines placed by hand: guides while one is dragged, and a pass
// that sets them in straight, evenly spaced rows parallel to the ridge.

import type { BuildingModel } from './types'

type Point = [number, number]

/** A dragged turbine snaps to the line of another one this close (m). */
export const GUIDE_SNAP_M = 0.6
/** Turbines closer than this across the ridge go in the same row (m). */
export const ROW_GAP_M = 1.5

const round = (v: number) => Math.round(v * 100) / 100

/** Axis rows run along: 0 is the length (x), 1 the width (y). */
export const rowAxis = (model: BuildingModel): 0 | 1 => (model.roof.ridgeAxis === 'width' ? 1 : 0)

/**
 * The position of a dragged turbine snapped to the row and the column of the
 * others when it comes close, and the guide lines it snapped to.
 */
export function snapToGuides(point: Point, others: Point[], tolerance = GUIDE_SNAP_M): { point: Point; guideX: number | null; guideY: number | null } {
  const nearest = (axis: 0 | 1) => {
    let best: number | null = null
    for (const o of others) {
      const d = Math.abs(o[axis] - point[axis])
      if (d <= tolerance && (best === null || d < Math.abs(best - point[axis]))) best = o[axis]
    }
    return best
  }
  const guideX = nearest(0)
  const guideY = nearest(1)
  return { point: [guideX ?? point[0], guideY ?? point[1]], guideX, guideY }
}

/**
 * The same turbines set in continuous rows parallel to the ridge. Turbines
 * within `gap` of each other across the ridge share one line (their mean); a
 * turbine left alone joins the nearest row. Along a row, each stretch of
 * neighbours is spread evenly between its first and last turbine; one far
 * from the rest keeps its place along the row. The count never changes.
 */
export function alignInRows(positions: Point[], axis: 0 | 1, gap = ROW_GAP_M): Point[] {
  if (positions.length < 2) return positions.map((p) => [p[0], p[1]])
  const across: 0 | 1 = axis === 0 ? 1 : 0
  const at = (i: number) => positions[i]!
  const order = positions.map((_, i) => i).sort((a, b) => at(a)[across] - at(b)[across])
  let rows: number[][] = []
  for (const i of order) {
    const row = rows[rows.length - 1]
    const last = row?.[row.length - 1]
    if (row && last !== undefined && at(i)[across] - at(last)[across] <= gap) row.push(i)
    else rows.push([i])
  }
  const lineOf = (row: number[]) => row.reduce((sum, i) => sum + at(i)[across], 0) / row.length
  // A turbine alone in its row goes to the nearest row of two or more.
  const groups = rows.filter((r) => r.length > 1)
  // Each row's line is set by its own turbines, before any lone one joins it.
  const lines = new Map(rows.map((r) => [r, round(lineOf(r))]))
  if (groups.length > 0) {
    for (const lone of rows.filter((r) => r.length === 1)) {
      const i = lone[0]!
      const nearest = groups.reduce((best, r) => (Math.abs(lines.get(r)! - at(i)[across]) < Math.abs(lines.get(best)! - at(i)[across]) ? r : best))
      nearest.push(i)
    }
    rows = groups
  }
  const result: Point[] = positions.map((p) => [p[0], p[1]])
  for (const row of rows) {
    const line = lines.get(row)!
    const along = [...row].sort((a, b) => at(a)[axis] - at(b)[axis])
    const gaps = along.slice(1).map((i, k) => at(i)[axis] - at(along[k]!)[axis]).sort((a, b) => a - b)
    const typical = gaps[Math.floor(gaps.length / 2)] ?? 0
    // Stretches of neighbours: a gap much wider than the usual one starts a new stretch.
    const stretches: number[][] = []
    along.forEach((i, k) => {
      const previous = along[k - 1]
      if (previous === undefined || at(i)[axis] - at(previous)[axis] > Math.max(2 * typical, gap)) stretches.push([i])
      else stretches[stretches.length - 1]!.push(i)
    })
    for (const stretch of stretches) {
      const first = at(stretch[0]!)[axis]
      const last = at(stretch[stretch.length - 1]!)[axis]
      const step = stretch.length > 1 ? (last - first) / (stretch.length - 1) : 0
      stretch.forEach((i, k) => {
        const p: Point = [0, 0]
        p[axis] = round(first + step * k)
        p[across] = line
        result[i] = p
      })
    }
  }
  return result
}

/** How far apart the turbines are, for a note beside the roof plan (m). */
export interface Spacing {
  /** Usual distance between neighbours in a row: the least and the most over the rows. */
  inRow: [number, number] | null
  /** Distance between the lines of neighbouring rows: the least and the most. */
  betweenRows: [number, number] | null
  /** The two turbines closest to each other, centre to centre. */
  closest: number | null
}

/** The rows `alignInRows` would see, each with its line, before any change. */
function rowsOf(positions: Point[], axis: 0 | 1, gap: number): { line: number; along: number[] }[] {
  const across: 0 | 1 = axis === 0 ? 1 : 0
  const sorted = [...positions].sort((a, b) => a[across] - b[across])
  const rows: Point[][] = []
  for (const p of sorted) {
    const row = rows[rows.length - 1]
    const last = row?.[row.length - 1]
    if (row && last && p[across] - last[across] <= gap) row.push(p)
    else rows.push([p])
  }
  return rows.map((r) => ({ line: r.reduce((s, p) => s + p[across], 0) / r.length, along: r.map((p) => p[axis]).sort((a, b) => a - b) }))
}

const span = (values: number[]): [number, number] | null => (values.length === 0 ? null : [Math.min(...values), Math.max(...values)])

export function spacingOf(positions: Point[], axis: 0 | 1, gap = ROW_GAP_M): Spacing {
  if (positions.length < 2) return { inRow: null, betweenRows: null, closest: null }
  const rows = rowsOf(positions, axis, gap)
  // The usual gap of each row: its median, so one turbine set apart does not count.
  const usual = rows.flatMap((r) => {
    const gaps = r.along.slice(1).map((v, k) => v - r.along[k]!).sort((a, b) => a - b)
    return gaps.length === 0 ? [] : [gaps[Math.floor(gaps.length / 2)]!]
  })
  const between = rows.slice(1).map((r, k) => r.line - rows[k]!.line)
  let closest = Infinity
  for (let i = 0; i < positions.length; i++)
    for (let j = i + 1; j < positions.length; j++) closest = Math.min(closest, Math.hypot(positions[i]![0] - positions[j]![0], positions[i]![1] - positions[j]![1]))
  return { inRow: span(usual), betweenRows: span(between), closest: round(closest) }
}

/** Distance from `point` to the nearest of `others`, centre to centre (m). */
export const nearestDistance = (point: Point, others: Point[]): number | null =>
  others.length === 0 ? null : round(Math.min(...others.map((o) => Math.hypot(o[0] - point[0], o[1] - point[1]))))
