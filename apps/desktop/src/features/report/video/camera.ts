// The camera of the video: it travels on rails around a building that stays
// still. Bearings are measured from the side the format shows best (the long
// one on a screen, the narrow one on a phone), and the building can be gone
// around either way, whichever leads better to what is shown up close.

import * as THREE from 'three'
import { maxHeight } from '@yuxi/ui/lib/geometry'
import type { BuildingModel, VideoFormat } from '@yuxi/ui/lib/types'
import type { Tour } from './story'
import { clamp } from './timeline'

type Point = [number, number, number]
/** Time (s), bearing and elevation (degrees), distance (1: the whole building just fits) and the point looked at (m). */
type Shot = [t: number, bearing: number, elevation: number, far: number, at: Point]

/** Something in a wall to be seen up close. */
export interface WallFocus {
  at: Point
  /** Which way its wall faces. */
  normal: [number, number]
  sizeM: number
}

const FOV = 34
/** The flight over the roof comes at least this close to the turbines (m), however large the building is. */
const OVER_ROOF_M = 27
/** How far to the side of a wall's front the camera stands to show something in it. */
const ASIDE = 23
const degrees = (rad: number) => (rad * 180) / Math.PI
const radians = (deg: number) => (deg * Math.PI) / 180

export class FilmCamera {
  readonly three: THREE.PerspectiveCamera
  private shots: Shot[]
  private corners: THREE.Vector3[]
  private centre: THREE.Vector3

  constructor(model: BuildingModel, private format: VideoFormat, private width: number, private height: number, tour: Tour, roof: Point, focus: WallFocus | null) {
    this.three = new THREE.PerspectiveCamera(FOV, width / height, 0.2, 5000)
    this.three.up.set(0, 0, 1)
    const { lengthM: l, widthM: w } = model.envelope
    const top = maxHeight(model)
    this.corners = [0, l].flatMap((x) => [0, w].flatMap((y) => [0, top].map((z) => new THREE.Vector3(x, y, z))))
    this.centre = new THREE.Vector3(l / 2, w / 2, top * 0.4)
    this.shots = this.plan(model, tour, roof, focus)
  }

  private plan(model: BuildingModel, tour: Tour, roof: Point, focus: WallFocus | null): Shot[] {
    const { lengthM: l, widthM: w } = model.envelope
    const top = maxHeight(model)
    const tall = this.format === 'vertical'
    const middle = (z: number): Point => [l / 2, w / 2, z * top]
    const near = (z: number): Point => [(l / 2 + roof[0]) / 2, (w / 2 + roof[1]) / 2, (z * top + roof[2]) / 2]
    const above: Point = [roof[0], roof[1], roof[2] + Math.min(0.05 * top, 0.7)]
    const low = (bearing: number, elevation: number, far: number) => Math.min(far, OVER_ROOF_M / this.fit(bearing, elevation))

    // A stretch towards the wall and away from it: `side` is the bearing the camera takes there.
    const close = (side: number): Shot[] => {
      if (!focus) return []
      const distance = Math.max(focus.sizeM * (tall ? 17 : 13), 3.5) / this.fit(side, 8)
      const far = Math.min(distance, 0.45)
      const inward: Point = [focus.at[0] - focus.normal[0] * 0.08 * w, focus.at[1] - focus.normal[1] * 0.08 * w, focus.at[2] + 0.02 * top]
      return [
        [25.8, side, 8, far, focus.at],
        [28.6, side + 5, 9, Math.min(far * 1.2, 0.5), inward],
      ]
    }
    const start: Shot[] = tall
      ? [[0, 12, 15, 1.2, middle(0.4)], [4, 20, 17, 1.08, middle(0.4)], [8, 32, 25, 1.02, middle(0.4)], [12, 46, 28, 1, middle(0.35)], [15.2, 38, 40, 1.02, middle(0.5)]]
      : [[0, -56, 12, 1.2, middle(0.4)], [4, -48, 14, 1.06, middle(0.35)], [8, -31, 21, 1.02, middle(0.35)], [12, -14, 25, 1.02, middle(0.3)], [15.2, -6, 36, 1.02, middle(0.45)]]
    const end: Shot[] = tall
      ? [[32.4, 38, 22, 0.98, middle(0.42)], [37.5, 20, 27, 1.02, middle(0.45)], [47, 2, 30, 1.1, middle(0.4)]]
      : [[32.4, -34, 19, 0.98, middle(0.4)], [37.5, -14, 24, 1.02, middle(0.4)], [47, 6, 30, 1.1, middle(0.4)]]
    const flight: Shot[] = tall
      ? [[18.4, 20, 46, 0.98, middle(0.7)], [20.6, 6, 30, 0.5, near(1)], [22.8, 10, 17, low(0, 17, 0.3), above]]
      : [[18.4, -22, 42, 0.98, middle(0.7)], [20.6, -50, 28, 0.52, near(1)], [22.8, -74, 15, low(0, 15, 0.27), above]]
    const approach: Shot[] = tall ? [[18.4, 24, 30, 0.98, middle(0.5)], [21.8, 14, 18, 0.8, middle(0.4)]] : [[18.4, -20, 26, 0.98, middle(0.45)], [21.8, -34, 16, 0.8, middle(0.4)]]
    const overRoof: Shot[] = tall ? [[26, 26, 24, 0.42, above], [29, 40, 24, 0.86, middle(0.5)]] : [[26, -62, 22, 0.42, above], [29, -46, 21, 0.86, middle(0.45)]]
    const around: Shot[] = tall ? [[21, 8, 34, 0.98, middle(0.45)], [27, 26, 26, 0.98, middle(0.42)]] : [[21, -40, 30, 0.98, middle(0.4)], [27, -52, 22, 0.98, middle(0.4)]]

    const onTheWay = tour === 'roof_and_wall' ? flight : tour === 'wall' ? approach : tour === 'roof' ? [...flight, ...overRoof] : around
    // The side the format shows best, seen from the front or from the back, going around one way or the other.
    const long = l >= w ? -90 : 0
    const front = tall ? long - 90 : long
    let best: { cost: number; shots: Shot[] } | null = null
    for (const base of [front, front + 180]) {
      for (const way of [1, -1]) {
        const turn = (shots: Shot[]): Shot[] => shots.map(([t, bearing, ...rest]) => [t, base + way * bearing, ...rest])
        const [first, last] = [turn([...start, ...onTheWay]), turn(end)]
        if (!focus || tour === 'roof' || tour === 'around') return [...first, ...last]
        const facing = degrees(Math.atan2(focus.normal[1], focus.normal[0]))
        for (const side of [facing - ASIDE, facing + ASIDE]) {
          for (const lap of [-360, 0, 360]) {
            const bearing = side + lap
            const cost = Math.abs(bearing - first[first.length - 1][1]) + Math.abs(bearing - last[0][1])
            if (!best || cost < best.cost) best = { cost, shots: [...first, ...close(bearing), ...last] }
          }
        }
      }
    }
    return best!.shots
  }

  /** Distance at which the whole building fits, seen from a bearing and an elevation. */
  private fit(bearing: number, elevation: number): number {
    const { from, right, up } = axes(bearing, elevation)
    const half = Math.tan(radians(FOV) / 2)
    const share = this.format === 'vertical' ? 0.74 : 0.68
    let distance = 0
    for (const corner of this.corners) {
      const p = corner.clone().sub(this.centre)
      distance = Math.max(distance, p.dot(from) + Math.abs(p.dot(right)) / (half * this.three.aspect * 0.94), p.dot(from) + Math.abs(p.dot(up)) / (half * share))
    }
    return distance
  }

  /** Smooth through every shot and never past it: each is left at the average pace of its two sides, or slower where one of them hardly moves. */
  private rail(t: number): number[] {
    const { shots } = this
    const flat = (s: Shot) => [s[1], s[2], s[3], ...s[4]]
    let i = shots.findIndex((s) => s[0] > t) - 1
    if (i < 0) i = shots.length - 2
    const [a, b] = [shots[i], shots[i + 1]]
    const span = b[0] - a[0]
    const s = clamp((t - a[0]) / span)
    const pace = (n: number, c: number) => (flat(shots[n + 1])[c] - flat(shots[n])[c]) / (shots[n + 1][0] - shots[n][0])
    const slope = (n: number, c: number) => {
      if (n <= 0 || n >= shots.length - 1) return 0
      const [before, after] = [pace(n - 1, c), pace(n, c)]
      if (before * after <= 0) return 0
      const mean = (flat(shots[n + 1])[c] - flat(shots[n - 1])[c]) / (shots[n + 1][0] - shots[n - 1][0])
      return Math.sign(mean) * Math.min(Math.abs(mean), 3 * Math.abs(before), 3 * Math.abs(after))
    }
    return flat(a).map((from, c) => (2 * s ** 3 - 3 * s ** 2 + 1) * from + (s ** 3 - 2 * s ** 2 + s) * span * slope(i, c) + (3 * s ** 2 - 2 * s ** 3) * flat(b)[c] + (s ** 3 - s ** 2) * span * slope(i + 1, c))
  }

  moveTo(t: number) {
    const [bearing, elevation, far, x, y, z] = this.rail(t)
    const target = new THREE.Vector3(x, y, z)
    this.three.position.copy(target).addScaledVector(axes(bearing, elevation).from, this.fit(bearing, elevation) * far)
    this.three.lookAt(target)
    this.three.updateMatrixWorld()
    // Seen whole on a screen, the building sits a little below the middle: the title goes over it.
    const lift = this.format === 'vertical' ? 0 : -0.045 * clamp((far - 0.3) / 0.4)
    this.three.setViewOffset(this.width, this.height, 0, lift * this.height, this.width, this.height)
  }
}

function axes(bearing: number, elevation: number) {
  const [a, e] = [radians(bearing), radians(elevation)]
  const from = new THREE.Vector3(Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e))
  const right = new THREE.Vector3(0, 0, 1).cross(from).normalize()
  return { from, right, up: from.clone().cross(right) }
}
