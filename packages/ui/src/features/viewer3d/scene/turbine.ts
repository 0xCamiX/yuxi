// Wind turbine ventilators: a fixed base (flashing skirt and neck) and a vaned
// spherical head that spins. Proposed units are sized from the catalog;
// existing ones from their throat diameter.

import * as THREE from 'three'
import { existingRoofSpots, roofHeight } from '@yuxi/ui/lib/geometry'
import type { Catalog, Proposal } from '@yuxi/ui/lib/types'
import type { SceneContext } from './building'
import { existingSpinKey } from '../spin'
import { COLOR } from './colors'
import { cylinder } from './primitives'

/**
 * Vanes of a turbine head: curved blades from the lower ring to the cap,
 * bulging like a bulb and overlapping like louvers, which is what lets the air
 * out and keeps the rain from coming in.
 */
function vaneGeometry(radius: number, height: number, count = 20): THREE.BufferGeometry {
  const steps = 10
  const vertices: number[] = []
  const profile = (t: number) => radius * (0.6 - 0.26 * t + 0.52 * Math.sin(Math.PI * t))
  for (let vane = 0; vane < count; vane++) {
    const start = (vane / count) * 2 * Math.PI
    const point = (t: number, inner: boolean): [number, number, number] => {
      const r = profile(t) * (inner ? 0.74 : 1)
      const angle = start + 0.55 * t + (inner ? ((2 * Math.PI) / count) * 1.25 : 0)
      return [r * Math.cos(angle), r * Math.sin(angle), height * t]
    }
    for (let s = 0; s < steps; s++) {
      const [t0, t1] = [s / steps, (s + 1) / steps]
      const [p0, p1, p2, p3] = [point(t0, false), point(t1, false), point(t1, true), point(t0, true)]
      vertices.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.computeVertexNormals()
  return geometry
}

export interface TurbineSpec {
  throatCm: number
  /** Head diameter in inches; when unknown the head is one and a half throats wide. */
  nominalIn: number | null
  neckM: number
  /** Whose spin the head follows: the turbine model id, or the engine's key of an existing one. */
  spinKey: string
  /** Already installed: duller aluminium, and it answers to a click with this id. */
  existingId?: string
}

/** What a head carries in `userData.spin`, for the stage to turn it. */
export interface RotorSpin {
  key: string
  headDiameterM: number
}

/** Geometry and material of one turbine model, shared by all its units. */
function turbineParts({ throatCm, nominalIn, neckM, existingId }: TurbineSpec) {
  const existing = existingId !== undefined
  const throat = throatCm / 200
  const head = Math.max(nominalIn ? (nominalIn * 0.0254) / 2 : throat * 1.5, throat * 1.25)
  const height = 1.45 * head
  return {
    height,
    headDiameterM: 2 * head,
    aluminium: new THREE.MeshStandardMaterial({ color: existing ? COLOR.agedAluminium : COLOR.aluminium, metalness: 0.92, roughness: existing ? 0.5 : 0.26, side: THREE.DoubleSide }),
    skirt: cylinder(throat * 1.03, throat * 1.65, 0.14, 24),
    tube: cylinder(throat, throat, neckM + 0.04, 24),
    ring: new THREE.TorusGeometry(0.6 * head, 0.035 * head, 8, 28),
    vanes: vaneGeometry(head, height),
    cap: new THREE.SphereGeometry(0.36 * head, 20, 10, 0, 2 * Math.PI, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1, 0.45),
    shaft: cylinder(0.03 * head, 0.03 * head, height, 8),
    throat,
  }
}

/** Places one unit per position on the roof and returns the spinning heads. */
function installTurbines(ctx: SceneContext, positions: [number, number][], spec: TurbineSpec): THREE.Object3D[] {
  if (positions.length === 0) return []
  const parts = turbineParts(spec)
  const selected = spec.existingId !== undefined && ctx.selection === spec.existingId
  const rotors: THREE.Object3D[] = []
  for (const [x, y] of positions) {
    const z = roofHeight(ctx.model, x, y)
    const base = new THREE.Group()
    const skirt = new THREE.Mesh(parts.skirt, parts.aluminium)
    skirt.position.z = 0.07
    const tube = new THREE.Mesh(parts.tube, parts.aluminium)
    tube.position.z = spec.neckM / 2
    base.add(skirt, tube)
    base.position.set(x, y, z)

    const rotor = new THREE.Group()
    const ring = new THREE.Mesh(parts.ring, parts.aluminium)
    ring.position.z = 0.02
    const vanes = new THREE.Mesh(parts.vanes, parts.aluminium)
    const cap = new THREE.Mesh(parts.cap, parts.aluminium)
    cap.position.z = parts.height - 0.015
    const shaft = new THREE.Mesh(parts.shaft, parts.aluminium)
    shaft.position.z = parts.height / 2
    rotor.add(ring, vanes, cap, shaft)
    rotor.position.set(x, y, z + spec.neckM)
    rotor.userData.spin = { key: spec.spinKey, headDiameterM: parts.headDiameterM } satisfies RotorSpin
    ctx.group.add(base, rotor)
    rotors.push(rotor)

    if (spec.existingId !== undefined) {
      for (const mesh of [skirt, tube, vanes, cap]) {
        mesh.userData.id = spec.existingId
        ctx.selectables.push(mesh)
      }
      if (selected) {
        const marker = new THREE.Mesh(new THREE.TorusGeometry(parts.throat * 2.1, 0.035, 8, 32), new THREE.MeshBasicMaterial({ color: COLOR.accent }))
        marker.position.set(x, y, z + 0.1)
        ctx.group.add(marker)
      }
    }
  }
  return rotors
}

const MAX_EXISTING_UNITS = 300

/** Proposed groups and the wind turbines already on the roof. Returns every head, for the spin animation. */
export function addTurbines(ctx: SceneContext, proposal: Proposal | null | undefined, catalog: Catalog | null | undefined): THREE.Object3D[] {
  const rotors: THREE.Object3D[] = []
  for (const group of proposal?.groups ?? []) {
    const model = catalog?.turbines.find((t) => t.id === group.modelId)
    rotors.push(...installTurbines(ctx, group.positions, { throatCm: model?.throatCm ?? 50, nominalIn: model?.nominalDiameterIn ?? null, neckM: group.neckHeightM, spinKey: group.modelId }))
  }
  for (const item of ctx.model.existingVentilation) {
    if (item.kind !== 'wind_turbine' || !item.throatCm) continue
    // Where each was placed; those nobody placed are shown spread along the ridge.
    rotors.push(...installTurbines(ctx, existingRoofSpots(ctx.model, { ...item, quantity: Math.min(item.quantity, MAX_EXISTING_UNITS) }), { throatCm: item.throatCm, nominalIn: null, neckM: 0.3, spinKey: existingSpinKey(item.throatCm), existingId: item.id }))
  }
  return rotors
}
