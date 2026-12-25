// Particle system that integrates the velocity field computed by the core.
// Particles are born at the inlets in proportion to their flow, follow the
// interpolated velocity and die at the outlets, outside the air volume or of
// old age. Their colour encodes the air temperature or its speed. Some of them
// rise off the heat sources instead: hot, they climb on their own at first and
// the air carries them away as they cool. At a wall outlet a particle is seen
// going out; at a turbine it ends. When the building pulls air in through its
// turbines, the particles come down from the outside through each of them.

import * as THREE from 'three'
import type { FlowField, FlowPoint } from '@yuxi/ui/lib/types'
import type { ColorBy } from '../contract'
import { PALETTE } from './colors'

// Few enough that each arrow reads on its own.
const COUNT = 2200

/** The top of a heat source, where hot air leaves it: centre, footprint (m) and the heat it gives off (kW). */
export interface HeatEmitter {
  x: number
  y: number
  topM: number
  lengthM: number
  widthM: number
  kw: number
}

/** Real seconds a particle takes to leave through an outlet, and how far it goes out (m). */
const EXIT_S = 2
const EXIT_M = 1.6
/** Real seconds the air takes to come down through an inlet of the roof, from how high above it and from how wide around (m). */
const ENTER_S = 2.4
const ENTER_M = 3.4
const ENTER_SPREAD_M = 0.9
/** Particles kept at the inlets of the roof, per inlet and at most as a share of all: a small flow spread over many turbines must still show at each. */
const ENTER_PER_INLET = 12
const MAX_ENTER_SHARE = 0.2
/** Real seconds one of them follows the air of the room before it comes down again. */
const ENTER_STAY_S = 2.5
/** Real seconds the air takes to cross the building at its mean speed; the particles live about as long. */
const CROSSING_S = 18
/** How much the air wanders off its path (m per square root of a second), so it fills the room instead of running in lanes. */
const WANDER_M = 0.55
/** At most this share of the particles is air warmed by the roof, starting just under it. */
const MAX_ROOF_SHARE = 0.12

/** How far around a heat source (m, beyond its box) the air passing by is warmed, and in how many seconds it cools down again. */
const WARM_REACH_M = 1.5
const COOL_S = 4

/** At most this share of the particles is hot air, however much heat there is. */
const MAX_HEAT_SHARE = 0.15
/** Seconds a hot particle lives: it cools into the room's air. */
const HEAT_LIFE_S = [3, 7] as const

/** Temperature scale of the particles and the legend: from outdoors to one and a half times the indoor rise, in °C. */
export function temperatureRange(field: FlowField): [number, number] {
  return [field.outdoorTempC, field.outdoorTempC + Math.max(1.5 * (field.indoorTempC - field.outdoorTempC), 0.5)]
}

/** Upper end of the speed scale, in m/s. */
export function speedScaleMax(field: FlowField): number {
  return Math.max(2.5 * field.meanSpeedMs, 1e-4)
}

/** A random number around 0, mostly between -1 and 1. */
const jitter = () => Math.random() + Math.random() - 1

function decodeBytes(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
}

/** Little-endian f32 array, as every platform the app runs on stores them. */
function decodeFloats(base64: string): Float32Array {
  const bytes = decodeBytes(base64)
  return new Float32Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 4))
}

export class Particles {
  readonly object = new THREE.Group()
  /** Simulated seconds per real second. */
  readonly timeScale: number
  colorBy: ColorBy
  private velocity: Float32Array
  private temperature: Float32Array
  private fluid: Uint8Array
  private position = new Float32Array(COUNT * 3)
  private age = new Float32Array(COUNT)
  private lifetime = new Float32Array(COUNT)
  private stalled = new Float32Array(COUNT)
  private cumulativeFlow: number[] = []
  /** The inlets of the roof and their running flow; the particles below `lastFeeder` come in through them only. */
  private roofInlets: FlowPoint[] = []
  private roofFlow: number[] = []
  private lastFeeder = 0
  private sinkCells = new Set<number>()
  /** Way out of each outlet cell: across its wall, or up through the roof. */
  private sinkOut = new Map<number, [number, number, number]>()
  /** Seconds left of a particle's way out; above 0 it is leaving the building. */
  private exiting = new Float32Array(COUNT)
  private exitDir = new Float32Array(COUNT * 3)
  private exitCell = new Int32Array(COUNT)
  /** Seconds left of a particle's way in through the roof, and where it comes from and lands; above 0 it is still outside. */
  private entering = new Float32Array(COUNT)
  private enterFrom = new Float32Array(COUNT * 3)
  private enterTo = new Float32Array(COUNT * 3)
  /** Heat a particle picked up passing by a heat source, from 0 (none) to 1; it fades as the particle mixes. */
  private warmth = new Float32Array(COUNT)
  private heatFlow: number[] = []
  /** Particles from this index on rise off the heat sources. */
  private firstHot = COUNT
  /** Particles from this index up to `firstHot` start under the roof, warmed by it. */
  private firstRoof = COUNT
  /** Speed of a hot particle's own climb at birth, in the units particles are drawn with. */
  private lift = new Float32Array(COUNT)
  private hot = new THREE.Color(PALETTE[PALETTE.length - 1])
  private trails: THREE.LineSegments
  private points: THREE.Points
  private v = [0, 0, 0]
  private referenceSpeed: number
  private gain = 1
  private range: [number, number]
  private color = new THREE.Color()

  /** `bounds` is the box (x, y, z) the particles may occupy, in metres; `roofAt` the height of the roof over a point of the plan. */
  constructor(private field: FlowField, private bounds: [number, number, number], colorBy: ColorBy, private heat: HeatEmitter[] = [], private roofWarmth = 0, private roofAt: (x: number, y: number) => number = () => Infinity) {
    this.velocity = decodeFloats(field.velocityB64)
    this.temperature = decodeFloats(field.temperatureB64)
    this.fluid = decodeBytes(field.fluidB64)
    this.colorBy = colorBy
    this.range = temperatureRange(field)
    let sum = 0
    for (const source of field.sources) this.cumulativeFlow.push((sum += source.flowM3s))
    this.roofInlets = field.sources.filter((source) => source.roof)
    let roofSum = 0
    for (const inlet of this.roofInlets) this.roofFlow.push((roofSum += inlet.flowM3s))
    this.lastFeeder = Math.round(Math.min(this.roofInlets.length * ENTER_PER_INLET, COUNT * MAX_ENTER_SHARE))
    for (const sink of field.sinks) {
      const id = this.cell(sink.x, sink.y, sink.z - field.cellSizeM * 0.5)
      this.sinkCells.add(id)
      // An outlet on a wall is seen letting the air out across it; at the turbines and the ceiling the air just ends.
      const near = [sink.x, bounds[0] - sink.x, sink.y, bounds[1] - sink.y]
      const wall = near.indexOf(Math.min(...near))
      if (near[wall] <= field.cellSizeM) this.sinkOut.set(id, ([[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0]] as const)[wall].slice() as [number, number, number])
    }
    this.heat = heat.filter((h) => h.kw > 0 && h.topM < bounds[2] - 0.3)
    let heatSum = 0
    for (const h of this.heat) this.heatFlow.push((heatSum += h.kw))
    // More heat, more hot air: a square root so a lamp still shows beside an oven.
    if (heatSum > 0) this.firstHot = COUNT - Math.round(COUNT * Math.min(MAX_HEAT_SHARE, 0.03 + 0.012 * Math.sqrt(heatSum)))
    // The hotter the roof, the more of the air under it starts warm, spread over the whole roof.
    this.roofWarmth = Math.min(Math.max(roofWarmth, 0), 1)
    this.firstRoof = this.firstHot - Math.round(COUNT * MAX_ROOF_SHARE * this.roofWarmth)
    // Real air crosses the building in minutes: it is sped up to show in some fifteen seconds.
    this.referenceSpeed = Math.max(field.meanSpeedMs, 1e-6)
    this.timeScale = Math.max(...bounds) / this.referenceSpeed / CROSSING_S

    const trailGeometry = new THREE.BufferGeometry()
    trailGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(COUNT * 6), 3))
    trailGeometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(COUNT * 6), 3))
    this.trails = new THREE.LineSegments(trailGeometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8 }))
    const pointGeometry = new THREE.BufferGeometry()
    pointGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3))
    pointGeometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3))
    this.points = new THREE.Points(pointGeometry, new THREE.PointsMaterial({ size: 3.2, sizeAttenuation: false, vertexColors: true }))
    this.trails.frustumCulled = false
    this.points.frustumCulled = false
    this.object.add(this.trails, this.points)
    for (let i = 0; i < COUNT; i++) {
      this.spawn(i)
      // Spread ages, so the flow looks continuous from the first frame.
      this.age[i] = Math.random() * this.lifetime[i]
      // The air of the inlets starts already spread over the room, as if it had been flowing for a while.
      if (i >= this.lastFeeder && i < this.firstRoof && field.sources.length > 0) this.scatter(i)
      // The ones at the roof start at different heights of their way in.
      else if (this.entering[i] > 0) this.entering[i] = ENTER_S * Math.random() + 0.01
    }
    if (field.sources.length > 0) for (let k = 0; k < 90; k++) this.advance(1 / 30)
  }

  private cell(x: number, y: number, z: number): number {
    const { nx, ny, nz, cellSizeM: d } = this.field
    const i = Math.min(Math.max(Math.floor(x / d), 0), nx - 1)
    const j = Math.min(Math.max(Math.floor(y / d), 0), ny - 1)
    const k = Math.min(Math.max(Math.floor(z / d), 0), nz - 1)
    return i + nx * (j + ny * k)
  }

  /** Velocity interpolated between the neighbouring cell centres, left in `this.v`. */
  private sample(x: number, y: number, z: number) {
    const { nx, ny, nz, cellSizeM: d } = this.field
    const gx = Math.min(Math.max(x / d - 0.5, 0), nx - 1.001)
    const gy = Math.min(Math.max(y / d - 0.5, 0), ny - 1.001)
    const gz = Math.min(Math.max(z / d - 0.5, 0), nz - 1.001)
    const [i, j, k] = [Math.floor(gx), Math.floor(gy), Math.floor(gz)]
    const [fx, fy, fz] = [gx - i, gy - j, gz - k]
    const v = this.v
    v[0] = v[1] = v[2] = 0
    for (let c = 0; c < 8; c++) {
      const [di, dj, dk] = [c & 1, (c >> 1) & 1, (c >> 2) & 1]
      const weight = (di ? fx : 1 - fx) * (dj ? fy : 1 - fy) * (dk ? fz : 1 - fz)
      const id = 3 * (Math.min(i + di, nx - 1) + nx * (Math.min(j + dj, ny - 1) + ny * Math.min(k + dk, nz - 1)))
      v[0] += weight * this.velocity[id]
      v[1] += weight * this.velocity[id + 1]
      v[2] += weight * this.velocity[id + 2]
    }
  }

  /**
   * Samples the velocity and computes the gain the advance is drawn with. Real
   * flow drops very quickly away from an opening; the range is compressed
   * (square root) so that a particle travels the whole path. Returns the real speed.
   */
  private sampleVisual(x: number, y: number, z: number): number {
    this.sample(x, y, z)
    const speed = Math.hypot(this.v[0], this.v[1], this.v[2])
    this.gain = speed > 1e-12 ? Math.sqrt(this.referenceSpeed / speed) : 0
    return speed
  }

  /** (Re)starts hot particle `i` over a heat source picked in proportion to its heat. */
  private spawnHot(i: number) {
    const total = this.heatFlow[this.heatFlow.length - 1]
    const pick = Math.random() * total
    const h = this.heat[Math.max(0, this.heatFlow.findIndex((a) => a >= pick))]
    const [lx, ly, lz] = this.bounds
    const inside = (value: number, max: number) => Math.min(Math.max(value, 0.04), max - 0.04)
    this.lifetime[i] = HEAT_LIFE_S[0] + Math.random() * (HEAT_LIFE_S[1] - HEAT_LIFE_S[0])
    // A large oven pushes its air up faster than a small one.
    this.lift[i] = this.referenceSpeed * (0.5 + 0.9 * Math.min(1, Math.sqrt(h.kw / 60)))
    // From a little beyond the box, so the warm air reads as a haze and not as a jet.
    this.position[3 * i] = inside(h.x + (Math.random() - 0.5) * (h.lengthM + 1.5), lx)
    this.position[3 * i + 1] = inside(h.y + (Math.random() - 0.5) * (h.widthM + 1.5), ly)
    this.position[3 * i + 2] = inside(h.topM + 0.1 + Math.random() * 0.3, lz)
  }

  /** Moves particle `i` to a random spot in the air of the room. */
  private scatter(i: number) {
    const [lx, ly, lz] = this.bounds
    this.entering[i] = 0
    for (let tries = 0; tries < 12; tries++) {
      const [x, y, z] = [Math.random() * lx, Math.random() * ly, Math.random() * lz]
      if (this.fluid[this.cell(x, y, z)] !== 1) continue
      this.position[3 * i] = x
      this.position[3 * i + 1] = y
      this.position[3 * i + 2] = z
      return
    }
  }

  /** (Re)starts particle `i` in the air just under the roof, anywhere over the plan, warm. */
  private spawnUnderRoof(i: number) {
    const { nx, ny, nz, cellSizeM: d } = this.field
    const [lx, ly] = this.bounds
    this.lifetime[i] = CROSSING_S * (0.5 + Math.random() * 0.5)
    const [x, y] = [Math.min(Math.random() * lx, lx - 0.04), Math.min(Math.random() * ly, ly - 0.04)]
    const [ci, cj] = [Math.min(Math.floor(x / d), nx - 1), Math.min(Math.floor(y / d), ny - 1)]
    let k = nz - 1
    while (k > 0 && this.fluid[ci + nx * (cj + ny * k)] === 0) k--
    this.position[3 * i] = x
    this.position[3 * i + 1] = y
    this.position[3 * i + 2] = (k + 0.2 + Math.random() * 0.5) * d
    this.warmth[i] = 0.45 + 0.5 * this.roofWarmth
  }

  /** (Re)starts particle `i` at an inlet picked in proportion to its flow, or over a heat source. */
  private spawn(i: number) {
    const sources = this.field.sources
    this.age[i] = 0
    this.stalled[i] = 0
    this.exiting[i] = 0
    this.entering[i] = 0
    this.warmth[i] = 0
    if (i >= this.firstHot) return this.spawnHot(i)
    if (i >= this.firstRoof) return this.spawnUnderRoof(i)
    this.lifetime[i] = CROSSING_S * (0.9 + Math.random() * 0.9)
    if (sources.length === 0) {
      this.position[3 * i + 2] = -100
      return
    }
    const feeder = i < this.lastFeeder
    const [from, flows] = feeder ? [this.roofInlets, this.roofFlow] : [sources, this.cumulativeFlow]
    const pick = Math.random() * flows[flows.length - 1]
    const source = from[Math.max(0, flows.findIndex((a) => a >= pick))]
    if (feeder) this.lifetime[i] = ENTER_STAY_S * (0.7 + 0.6 * Math.random())
    const d = this.field.cellSizeM
    const [lx, ly, lz] = this.bounds
    const inside = (value: number, max: number) => Math.min(Math.max(value, 0.04), max - 0.04)
    // Through the roof it is seen coming down from the outside, drawn together into the throat.
    if (source.roof) {
      const [angle, radius] = [Math.random() * 2 * Math.PI, ENTER_SPREAD_M * Math.sqrt(Math.random())]
      const [ox, oy] = [Math.cos(angle) * radius, Math.sin(angle) * radius]
      this.enterFrom.set([source.x + ox, source.y + oy, Math.min(source.z, this.roofAt(source.x, source.y)) + ENTER_M], 3 * i)
      this.enterTo.set([source.x + ox * 0.2, source.y + oy * 0.2, source.z - d * 0.5], 3 * i)
      this.entering[i] = ENTER_S
      this.position.set(this.enterFrom.subarray(3 * i, 3 * i + 3), 3 * i)
      return
    }
    // Over a little more than the opening, so the air coming in fans out.
    this.position[3 * i] = inside(source.x + (Math.random() - 0.5) * 2 * d, lx)
    this.position[3 * i + 1] = inside(source.y + (Math.random() - 0.5) * 2 * d, ly)
    this.position[3 * i + 2] = inside(source.z + (Math.random() - 0.5) * 2 * d, lz)
  }

  /** Brings particle `i` down through the roof by `seconds` of wall-clock time, leaving in `vis` the velocity it is drawn with. */
  private enter(i: number, seconds: number, vis: number[]) {
    this.entering[i] = Math.max(0, this.entering[i] - seconds)
    const done = 1 - this.entering[i] / ENTER_S
    for (let axis = 0; axis < 3; axis++) {
      const [from, to] = [this.enterFrom[3 * i + axis], this.enterTo[3 * i + axis]]
      this.position[3 * i + axis] = from + (to - from) * done
      vis[axis] = (to - from) / ENTER_S / this.timeScale
    }
    // It may land across the edge of a sloping roof: right under the turbine there is always air.
    if (this.entering[i] === 0 && this.fluid[this.cell(this.position[3 * i], this.position[3 * i + 1], this.position[3 * i + 2])] !== 1) {
      this.position[3 * i] = this.enterFrom[3 * i] + (this.enterTo[3 * i] - this.enterFrom[3 * i]) / 0.8
      this.position[3 * i + 1] = this.enterFrom[3 * i + 1] + (this.enterTo[3 * i + 1] - this.enterFrom[3 * i + 1]) / 0.8
    }
  }

  /** Air passing close to a heat source picks up its heat, the more the more heat it gives off; away from them it cools. */
  private warm(i: number, x: number, y: number, z: number, seconds: number) {
    let gain = 0
    for (const h of this.heat) {
      const dx = Math.max(0, Math.abs(x - h.x) - h.lengthM / 2)
      const dy = Math.max(0, Math.abs(y - h.y) - h.widthM / 2)
      if (dx > WARM_REACH_M || dy > WARM_REACH_M || z < h.topM - 2) continue
      const closeness = 1 - Math.hypot(dx, dy) / (WARM_REACH_M * Math.SQRT2)
      gain += closeness * (0.6 + 2 * Math.min(1, Math.sqrt(h.kw / 60)))
    }
    this.warmth[i] = Math.min(1, this.warmth[i] * Math.exp(-seconds / COOL_S) + gain * seconds)
  }

  /** Colours particle `i` by the air of cell `id` (outdoor air when negative) and draws it with its trail against `vis`. */
  private draw(i: number, x: number, y: number, z: number, vis: number[], id: number, speed: number, isHot: boolean, trailPosition: THREE.BufferAttribute, trailColor: THREE.BufferAttribute, pointPosition: THREE.BufferAttribute, pointColor: THREE.BufferAttribute) {
    const [tMin, tMax] = this.range
    const color = this.color
    const fraction = this.colorBy === 'temperature' ? (id < 0 ? 0 : (this.temperature[id] - tMin) / (tMax - tMin)) : speed / speedScaleMax(this.field)
    const t = Math.min(Math.max(fraction, 0), 1) * (PALETTE.length - 1)
    const a = Math.min(Math.floor(t), PALETTE.length - 2)
    color.lerpColors(PALETTE[a], PALETTE[a + 1], t - a)
    // Hot air leaves the source at the top of the scale and takes the colour of the air around it as it mixes.
    if (isHot) color.lerp(this.hot, Math.max(0, 1 - this.age[i] / this.lifetime[i]))
    // Air that passed by a heat source carries some of its heat for a while.
    else if (this.warmth[i] > 0.01) color.lerp(this.hot, 0.85 * this.warmth[i])
    // Trail against the drawn velocity, with a bounded length: long enough to read as an arrow even when the air is slow.
    // The cells under a slope reach a little over it: the air of the room is drawn under the roof all the same.
    if (id >= 0 && this.exiting[i] <= 0) z = Math.min(z, this.roofAt(x, y) - 0.1)
    const drawn = Math.hypot(vis[0], vis[1], vis[2])
    const trail = drawn > 1e-12 ? Math.min(Math.max(drawn * this.timeScale * 0.4, 0.25), 1.4) / drawn : 0
    trailPosition.setXYZ(2 * i, x, y, z)
    trailPosition.setXYZ(2 * i + 1, x - vis[0] * trail, y - vis[1] * trail, z - vis[2] * trail)
    trailColor.setXYZ(2 * i, color.r, color.g, color.b)
    trailColor.setXYZ(2 * i + 1, color.r * 0.55 + 0.4, color.g * 0.55 + 0.4, color.b * 0.55 + 0.4)
    pointPosition.setXYZ(i, x, y, z)
    pointColor.setXYZ(i, color.r, color.g, color.b)
  }

  /** Moves every particle by `realSeconds` of wall-clock time and refreshes the buffers. */
  advance(realSeconds: number) {
    const { cellSizeM: d, meanSpeedMs } = this.field
    const dt = Math.min(realSeconds, 0.05) * this.timeScale
    const [lx, ly, lz] = this.bounds
    const trailPosition = this.trails.geometry.getAttribute('position') as THREE.BufferAttribute
    const trailColor = this.trails.geometry.getAttribute('color') as THREE.BufferAttribute
    const pointPosition = this.points.geometry.getAttribute('position') as THREE.BufferAttribute
    const pointColor = this.points.geometry.getAttribute('color') as THREE.BufferAttribute
    const v = this.v

    const vis = [0, 0, 0]
    // The velocity a particle is drawn with: the air's, compressed, and for hot air its own climb, which fades as it cools.
    const visual = (i: number, x: number, y: number, z: number) => {
      const speed = this.sampleVisual(x, y, z)
      vis[0] = v[0] * this.gain
      vis[1] = v[1] * this.gain
      vis[2] = v[2] * this.gain
      if (i >= this.firstHot) vis[2] += this.lift[i] * Math.max(0, 1 - this.age[i] / (0.6 * this.lifetime[i]))
      return speed
    }
    const exitSpeed = EXIT_M / EXIT_S / this.timeScale
    for (let i = 0; i < COUNT; i++) {
      let [x, y, z] = [this.position[3 * i], this.position[3 * i + 1], this.position[3 * i + 2]]
      const isHot = i >= this.firstHot
      // On its way out: it keeps going across the opening, then starts again at an inlet.
      if (this.exiting[i] > 0) {
        this.exiting[i] -= Math.min(realSeconds, 0.05)
        if (this.exiting[i] > 0) {
          vis[0] = this.exitDir[3 * i] * exitSpeed
          vis[1] = this.exitDir[3 * i + 1] * exitSpeed
          vis[2] = this.exitDir[3 * i + 2] * exitSpeed
          x += vis[0] * dt
          y += vis[1] * dt
          z += vis[2] * dt
          this.position[3 * i] = x
          this.position[3 * i + 1] = y
          this.position[3 * i + 2] = z
          this.draw(i, x, y, z, vis, this.exitCell[i], 0, isHot, trailPosition, trailColor, pointPosition, pointColor)
          continue
        }
        this.spawn(i)
        ;[x, y, z] = [this.position[3 * i], this.position[3 * i + 1], this.position[3 * i + 2]]
      }
      // Coming down through a turbine: still outdoor air.
      if (this.entering[i] > 0) {
        this.enter(i, Math.min(realSeconds, 0.05), vis)
        this.draw(i, this.position[3 * i], this.position[3 * i + 1], this.position[3 * i + 2], vis, -1, meanSpeedMs, isHot, trailPosition, trailColor, pointPosition, pointColor)
        continue
      }
      // Shorter steps near the openings, where the air runs faster.
      let speed = visual(i, x, y, z)
      const steps = Math.min(6, Math.max(1, Math.ceil((Math.hypot(vis[0], vis[1], vis[2]) * dt) / (0.5 * d))))
      for (let s = 0; s < steps; s++) {
        const before = z
        x += (vis[0] * dt) / steps
        y += (vis[1] * dt) / steps
        z += (vis[2] * dt) / steps
        // Hot air that meets the roof spreads under it instead of going through.
        if (isHot && (z > lz - 0.04 || (x >= 0 && y >= 0 && x <= lx && y <= ly && this.fluid[this.cell(x, y, z)] === 0))) z = before
        if (s < steps - 1) visual(i, x, y, z)
      }
      // Air does not run in lanes: each particle wanders a little off its path, more sideways than up and down.
      const wander = WANDER_M * Math.sqrt(Math.min(realSeconds, 0.05))
      const [wx, wy, wz] = [x + jitter() * wander, y + jitter() * wander, z + jitter() * wander * 0.4]
      if (wx > 0 && wy > 0 && wz > 0 && wx < lx && wy < ly && wz < lz && this.fluid[this.cell(wx, wy, wz)] === 1) [x, y, z] = [wx, wy, wz]
      speed = visual(i, x, y, z)
      this.age[i] += Math.min(realSeconds, 0.05)
      if (!isHot) this.warm(i, x, y, z, Math.min(realSeconds, 0.05))
      const moving = Math.hypot(vis[0], vis[1], vis[2]) > 0.002 * this.referenceSpeed
      this.stalled[i] = speed < 0.002 * meanSpeedMs && !moving ? this.stalled[i] + realSeconds : 0
      const outside = x < 0 || y < 0 || z < 0 || x > lx || y > ly || z > lz
      let id = outside ? -1 : this.cell(x, y, z)
      // Reaching an outlet, or crossing the wall where one is, the particle leaves through it.
      const at = this.cell(x, y, z)
      const out = this.age[i] > 0.3 && (outside || this.fluid[at] === 0 || this.sinkCells.has(at)) ? this.sinkOut.get(at) : undefined
      if (out) {
        this.exiting[i] = EXIT_S
        this.exitDir.set(out, 3 * i)
        this.exitCell[i] = at
        this.position[3 * i] = x
        this.position[3 * i + 1] = y
        this.position[3 * i + 2] = z
        this.draw(i, x, y, z, vis, at, speed, isHot, trailPosition, trailColor, pointPosition, pointColor)
        continue
      }
      if (outside || this.fluid[id] === 0 || (this.sinkCells.has(id) && this.age[i] > 0.3) || this.age[i] > this.lifetime[i] || this.stalled[i] > 1.2) {
        this.spawn(i)
        ;[x, y, z] = [this.position[3 * i], this.position[3 * i + 1], this.position[3 * i + 2]]
        if (this.entering[i] > 0) {
          this.enter(i, 0, vis)
          this.draw(i, x, y, z, vis, -1, meanSpeedMs, isHot, trailPosition, trailColor, pointPosition, pointColor)
          continue
        }
        speed = visual(i, x, y, z)
        id = this.cell(x, y, z)
      }
      this.position[3 * i] = x
      this.position[3 * i + 1] = y
      this.position[3 * i + 2] = z

      this.draw(i, x, y, z, vis, id, speed, isHot, trailPosition, trailColor, pointPosition, pointColor)
    }
    trailPosition.needsUpdate = trailColor.needsUpdate = pointPosition.needsUpdate = pointColor.needsUpdate = true
  }
}
