// Particle system that integrates the velocity field computed by the core.
// Particles are born at the inlets in proportion to their flow, follow the
// interpolated velocity and die at the outlets, outside the air volume or of
// old age. Their colour encodes the air temperature or its speed.

import * as THREE from 'three'
import type { FlowField } from '@yuxi/ui/lib/types'
import type { ColorBy } from '../contract'
import { PALETTE } from './colors'

const COUNT = 3600

/** Temperature scale of the particles and the legend: from outdoors to one and a half times the indoor rise, in °C. */
export function temperatureRange(field: FlowField): [number, number] {
  return [field.outdoorTempC, field.outdoorTempC + Math.max(1.5 * (field.indoorTempC - field.outdoorTempC), 0.5)]
}

/** Upper end of the speed scale, in m/s. */
export function speedScaleMax(field: FlowField): number {
  return Math.max(2.5 * field.meanSpeedMs, 1e-4)
}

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
  private sinkCells = new Set<number>()
  private trails: THREE.LineSegments
  private points: THREE.Points
  private v = [0, 0, 0]
  private referenceSpeed: number
  private gain = 1
  private range: [number, number]
  private color = new THREE.Color()

  /** `bounds` is the box (x, y, z) the particles may occupy, in metres. */
  constructor(private field: FlowField, private bounds: [number, number, number], colorBy: ColorBy) {
    this.velocity = decodeFloats(field.velocityB64)
    this.temperature = decodeFloats(field.temperatureB64)
    this.fluid = decodeBytes(field.fluidB64)
    this.colorBy = colorBy
    this.range = temperatureRange(field)
    let sum = 0
    for (const source of field.sources) this.cumulativeFlow.push((sum += source.flowM3s))
    for (const sink of field.sinks) this.sinkCells.add(this.cell(sink.x, sink.y, sink.z - field.cellSizeM * 0.5))
    // Real air crosses the building in minutes: it is sped up to show in a few seconds.
    this.referenceSpeed = Math.max(field.meanSpeedMs, 1e-6)
    this.timeScale = Math.max(...bounds) / this.referenceSpeed / 5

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

  /** (Re)starts particle `i` at an inlet picked in proportion to its flow. */
  private spawn(i: number) {
    const sources = this.field.sources
    this.age[i] = 0
    this.stalled[i] = 0
    this.lifetime[i] = 5 + Math.random() * 8
    if (sources.length === 0) {
      this.position[3 * i + 2] = -100
      return
    }
    const total = this.cumulativeFlow[this.cumulativeFlow.length - 1]
    const pick = Math.random() * total
    const source = sources[Math.max(0, this.cumulativeFlow.findIndex((a) => a >= pick))]
    const d = this.field.cellSizeM
    const [lx, ly, lz] = this.bounds
    const inside = (value: number, max: number) => Math.min(Math.max(value, 0.04), max - 0.04)
    this.position[3 * i] = inside(source.x + (Math.random() - 0.5) * d, lx)
    this.position[3 * i + 1] = inside(source.y + (Math.random() - 0.5) * d, ly)
    this.position[3 * i + 2] = inside(source.z + (Math.random() - 0.5) * d, lz)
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
    const speedMax = speedScaleMax(this.field)
    const [tMin, tMax] = this.range
    const color = this.color
    const v = this.v

    for (let i = 0; i < COUNT; i++) {
      let [x, y, z] = [this.position[3 * i], this.position[3 * i + 1], this.position[3 * i + 2]]
      // Shorter steps near the openings, where the air runs faster.
      let speed = this.sampleVisual(x, y, z)
      const steps = Math.min(6, Math.max(1, Math.ceil((speed * this.gain * dt) / (0.5 * d))))
      for (let s = 0; s < steps; s++) {
        x += (v[0] * this.gain * dt) / steps
        y += (v[1] * this.gain * dt) / steps
        z += (v[2] * this.gain * dt) / steps
        if (s < steps - 1) this.sampleVisual(x, y, z)
      }
      speed = this.sampleVisual(x, y, z)
      this.age[i] += Math.min(realSeconds, 0.05)
      this.stalled[i] = speed < 0.002 * meanSpeedMs ? this.stalled[i] + realSeconds : 0
      const outside = x < 0 || y < 0 || z < 0 || x > lx || y > ly || z > lz
      let id = outside ? -1 : this.cell(x, y, z)
      if (outside || this.fluid[id] === 0 || (this.sinkCells.has(id) && this.age[i] > 0.3) || this.age[i] > this.lifetime[i] || this.stalled[i] > 1.2) {
        this.spawn(i)
        ;[x, y, z] = [this.position[3 * i], this.position[3 * i + 1], this.position[3 * i + 2]]
        speed = this.sampleVisual(x, y, z)
        id = this.cell(x, y, z)
      }
      this.position[3 * i] = x
      this.position[3 * i + 1] = y
      this.position[3 * i + 2] = z

      const fraction = this.colorBy === 'temperature' ? (this.temperature[id] - tMin) / (tMax - tMin) : speed / speedMax
      const t = Math.min(Math.max(fraction, 0), 1) * (PALETTE.length - 1)
      const a = Math.min(Math.floor(t), PALETTE.length - 2)
      color.lerpColors(PALETTE[a], PALETTE[a + 1], t - a)
      // Trail against the velocity, with a bounded length.
      const trail = speed > 1e-12 ? Math.min(Math.max(speed * this.gain * this.timeScale * 0.2, 0.12), 1.4) / speed : 0
      trailPosition.setXYZ(2 * i, x, y, z)
      trailPosition.setXYZ(2 * i + 1, x - v[0] * trail, y - v[1] * trail, z - v[2] * trail)
      trailColor.setXYZ(2 * i, color.r, color.g, color.b)
      trailColor.setXYZ(2 * i + 1, color.r * 0.55 + 0.4, color.g * 0.55 + 0.4, color.b * 0.55 + 0.4)
      pointPosition.setXYZ(i, x, y, z)
      pointColor.setXYZ(i, color.r, color.g, color.b)
    }
    trailPosition.needsUpdate = trailColor.needsUpdate = pointPosition.needsUpdate = pointColor.needsUpdate = true
  }
}
