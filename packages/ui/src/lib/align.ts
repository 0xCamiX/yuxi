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
