// The four stages of the video, built with the same modules as the 3D view:
// the building closed, its inside today, what is proposed and the air with it.
// They share one renderer; two of them are drawn only while one gives way to
// the other.

import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { COLOR, INK, ROOF_TONE } from '@yuxi/ui/features/viewer3d/scene/colors'
import { addBuilding, type SceneContext } from '@yuxi/ui/features/viewer3d/scene/building'
import type { Animator } from '@yuxi/ui/features/viewer3d/scene/heat-plume'
import { Particles, type HeatEmitter } from '@yuxi/ui/features/viewer3d/scene/particles'
import { disposeTree } from '@yuxi/ui/features/viewer3d/scene/primitives'
import { addTurbines, type RotorSpin } from '@yuxi/ui/features/viewer3d/scene/turbine'
import { spinRadPerS } from '@yuxi/ui/features/viewer3d/spin'
import { changedFans } from '@yuxi/ui/lib/installed-fans'
import { existingWallSpots, fanWall, maxHeight, pointOnWall, roofHeight, wallNormal } from '@yuxi/ui/lib/geometry'
import type { BuildingModel, Catalog, FlowField, Proposal, Scenario, SimResult, VideoFormat, WallId } from '@yuxi/ui/lib/types'
import { FilmCamera, type WallFocus } from './camera'
import type { Story } from './story'
import { clamp, CUTS, ease, LANDING, type Stage } from './timeline'

export interface SceneInput {
  model: BuildingModel
  proposal: Proposal
  catalog: Catalog | null
  scenario: Scenario
  before: { result: SimResult; field: FlowField | null }
  after: { result: SimResult; field: FlowField | null }
}

interface Layer {
  group: THREE.Group
  animators: Animator[]
  rotors: { head: THREE.Object3D; radPerS: number }[]
  particles: Particles | null
}

/** Drawn larger than the video and scaled down: finer edges than antialiasing alone. */
const PIXEL_RATIO = 1.5
const SKY = ['#0c1815', '#16302a', '#0a1311'] as const
const GRID = 0x2c4a41
const SEAM = 0x5f6b68
const SEAM_STEP_M = 1.2
const POINT_PX = 4
/** A white roof in full light loses its slopes and its turbines: no roof is drawn lighter than this (0 to 1). */
const BRIGHTEST_ROOF = 0.46
const ROOF_COLORS: number[] = [...Object.values(ROOF_TONE), COLOR.coated, COLOR.polycarbonate]

/** Overshoots a little and settles, like something set down. */
const landing = (x: number) => {
  const k = clamp(x)
  return Math.max(1 + 2.9 * (k - 1) ** 3 + 1.9 * (k - 1) ** 2, 0.001)
}

/** The equipment in a wall the camera goes to: the first fan, or else the first louver, or a fan on site turned around. */
function wallFocus(model: BuildingModel, proposal: Proposal): WallFocus | null {
  const at = (wall: WallId, positionM: number, z: number, sizeM: number): WallFocus | null => {
    if (model.walls[wall].partyWall) return null
    const [x, y] = pointOnWall(model, wall, positionM)
    return { at: [x, y, z], normal: wallNormal(wall), sizeM }
  }
  const spots = [
    ...proposal.supplyFans.map((fan) => at(fan.wall, fan.positionM, fan.heightM, fan.diameterCm / 100)),
    ...proposal.inletLouvers.map((o) => at(o.wall, o.positionM, o.sillHeightM + o.heightM / 2, Math.max(o.widthM * 0.7, o.heightM))),
    ...changedFans(model, proposal.installedFans).flatMap(([fan, use]) => {
      const wall = fanWall(fan)
      return use === 'blows_in' && wall ? existingWallSpots(model, fan).map((s) => at(wall, s.positionM, s.heightM, (fan.diameterCm ?? 60) / 100)) : []
    }),
  ]
  return spots.find((s) => s !== null) ?? null
}

/** The turbine closest to the middle of them all; the middle of the roof without turbines. */
function roofFocus(model: BuildingModel, proposal: Proposal): [number, number, number] {
  const places = proposal.groups.flatMap((g) => g.positions)
  const mean = (i: 0 | 1, otherwise: number) => (places.length > 0 ? places.reduce((sum, p) => sum + p[i], 0) / places.length : otherwise)
  const middle: [number, number] = [mean(0, model.envelope.lengthM / 2), mean(1, model.envelope.widthM / 2)]
  const away = ([px, py]: [number, number]) => Math.hypot(px - middle[0], py - middle[1])
  const [x, y] = places.reduce((best, p) => (away(p) < away(best) ? p : best), places[0] ?? middle)
  return [x, y, roofHeight(model, x, y)]
}

export class FilmScene {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private environment: THREE.WebGLRenderTarget
  private camera: FilmCamera
  private layers: Record<Stage, Layer>
  private units: { parts: THREE.Object3D[]; at: number }[] = []

  constructor(private input: SceneInput, private story: Story, format: VideoFormat, private width: number, private height: number) {
    const { model, proposal } = input
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    this.renderer.setPixelRatio(PIXEL_RATIO)
    this.renderer.setSize(width, height, false)
    const room = new THREE.PMREMGenerator(this.renderer)
    this.environment = room.fromScene(new RoomEnvironment(), 0.04)
    room.dispose()
    this.scene.environment = this.environment.texture
    this.scene.environmentIntensity = 0.55
    const sky = new THREE.HemisphereLight(0xffffff, 0xb9c2c7, 0.9)
    sky.position.set(0, 0, 1)
    const sun = new THREE.DirectionalLight(0xffffff, 1.35)
    sun.position.set(-40, -60, 90)
    this.scene.add(sky, sun)
    this.scene.background = backdrop()

    this.camera = new FilmCamera(model, format, width, height, story.tour, roofFocus(model, proposal), wallFocus(model, proposal))
    this.layers = {
      today: this.layer(false, true),
      inside: this.layer(false, false),
      proposal: this.layer(true, true),
      air: this.layer(true, false),
    }
  }

  private layer(proposed: boolean, closed: boolean): Layer {
    const { model, catalog, scenario } = this.input
    const proposal = proposed ? this.input.proposal : null
    const { result, field } = proposed ? this.input.after : this.input.before
    const group = new THREE.Group()
    const animators: Animator[] = []
    const ctx: SceneContext = {
      group, model, animators, clipping: [], selectables: [], selection: null, confidenceThreshold: 0,
      size: Math.max(model.envelope.lengthM, model.envelope.widthM, 2 * maxHeight(model)),
      ink: { ...INK.dark, grid: GRID },
    }
    const kwOf = (id: string) => result.heatSources.find((h) => h.id === id)?.powerKw ?? null
    const moving = !closed && (proposed || this.story.airToday) && field !== null && field.sources.length > 0
    // The roof takes the colour of its temperature where it is the only thing that heats the room.
    const hotRoof = !closed && this.story.heatFromRoof
    addBuilding(ctx, {
      proposal, scenario, roofVisible: closed, wallLabel: () => '', heatLabels: 'hidden', heatKw: closed ? null : kwOf, heatPlume: !moving,
      roof: hotRoof ? { aboveC: result.roof.outerSurfaceTempC, belowC: result.roof.innerSurfaceTempC, heatFluxWm2: result.roof.heatFluxWm2, outdoorC: result.outdoorTempC, measured: false, aboveLabel: null, belowLabel: null } : null,
    })
    for (const child of [...group.children]) if (child instanceof THREE.Sprite) group.remove(child)

    const equipment = new THREE.Group()
    group.add(equipment)
    const heads = addTurbines({ ...ctx, group: equipment }, proposal, catalog)
    const wind = proposed ? this.story.spinFrom : result
    const spin = wind && { windMs: wind.assumptions.turbineWindMs, fraction: wind.assumptions.spinFraction }
    const rotors = heads.map((head) => {
      const { key, headDiameterM } = head.userData.spin as RotorSpin
      return { head, radPerS: spinRadPerS(spin, key, headDiameterM) }
    })
    if (closed) this.close(group, equipment)
    if (proposed && closed) this.land(equipment, heads.slice(0, this.input.proposal.groups.reduce((n, g) => n + g.positions.length, 0)))

    let particles: Particles | null = null
    if (moving && field) {
      const { lengthM, widthM } = model.envelope
      const heat: HeatEmitter[] = model.heatSources.flatMap((h) => {
        const kw = kwOf(h.id) ?? 0
        return h.xM === null || h.yM === null || !(kw > 0) ? [] : [{ x: h.xM, y: h.yM, topM: Math.max(h.zM, 0) + Math.max(h.heightM, 0.1), lengthM: Math.max(h.lengthM, 0.1), widthM: Math.max(h.widthM, 0.1), kw }]
      })
      particles = new Particles(field, [Math.min(field.nx * field.cellSizeM, lengthM), Math.min(field.ny * field.cellSizeM, widthM), field.nz * field.cellSizeM], 'temperature', heat, result.roof.heatFluxWm2 / 150, (x, y) => roofHeight(model, x, y))
      group.add(particles.object)
    }
    group.traverse((o) => {
      if (o instanceof THREE.Points && o.material instanceof THREE.PointsMaterial && particles) o.material.size = POINT_PX
    })
    group.visible = false
    this.scene.add(group)
    return { group, animators, rotors, particles }
  }

  /** Seen from outside, walls and roof are solid, and the roof shows the seams of its sheets. */
  private close(group: THREE.Group, equipment: THREE.Group) {
    group.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !(o.material instanceof THREE.MeshStandardMaterial) || !o.material.transparent) return
      o.material.opacity = 1
      o.material.transparent = false
      o.material.depthWrite = true
      const { color } = o.material
      if (ROOF_COLORS.includes(color.getHex())) color.multiplyScalar(Math.min(1, BRIGHTEST_ROOF / Math.max(color.r, color.g, color.b)))
    })
    const { model } = this.input
    const { lengthM: l, widthM: w } = model.envelope
    const alongX = model.roof.ridgeAxis === 'width'
    const [reach, across] = alongX ? [l, w] : [w, l]
    const steps = 24
    const seams: THREE.Vector3[] = []
    for (let q = SEAM_STEP_M / 2; q < across; q += SEAM_STEP_M) {
      const at = (i: number) => {
        const p = clamp((reach * i) / steps, 0.01, reach - 0.01)
        const [x, y] = alongX ? [p, q] : [q, p]
        return new THREE.Vector3(x, y, roofHeight(model, x, y) + 0.05)
      }
      for (let i = 0; i < steps; i++) seams.push(at(i), at(i + 1))
    }
    equipment.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(seams), new THREE.LineBasicMaterial({ color: SEAM, transparent: true, opacity: 0.45 })))
  }

  /** The proposed turbines come down one after another, from one end of the roof to the other. */
  private land(equipment: THREE.Group, heads: THREE.Object3D[]) {
    const { lengthM: l, widthM: w } = this.input.model.envelope
    const [first, last] = LANDING
    for (const head of heads) {
      const base = equipment.children[equipment.children.indexOf(head) - 1]
      this.units.push({ parts: [base, head], at: first + (last - first) * (0.84 * (head.position.x / l) + 0.16 * (head.position.y / w)) })
    }
  }

  /** Lets `dt` seconds go by for everything that moves on its own. */
  advance(dt: number) {
    for (const { animators, particles } of Object.values(this.layers)) {
      for (const step of animators) step(dt)
      particles?.advance(dt)
    }
  }

  /** Draws the moment `t` onto the page. */
  draw(t: number, page: CanvasRenderingContext2D) {
    for (const { rotors } of Object.values(this.layers)) for (const { head, radPerS } of rotors) head.rotation.z = -radPerS * t
    for (const { parts, at } of this.units) {
      for (const part of parts) {
        part.visible = t > at
        part.scale.setScalar(landing((t - at) / 0.55))
      }
    }
    this.camera.moveTo(t)
    const on = (Object.keys(CUTS) as Stage[]).filter((stage) => t >= CUTS[stage][0])
    const current = on[on.length - 1]
    const [from, to] = CUTS[current]
    const share = on.length > 1 ? ease((t - from) / (to - from)) : 1
    if (share < 1) this.render(on[on.length - 2], 1, page)
    this.render(current, share, page)
  }

  private render(stage: Stage, alpha: number, page: CanvasRenderingContext2D) {
    for (const [name, { group }] of Object.entries(this.layers)) group.visible = name === stage
    this.renderer.render(this.scene, this.camera.three)
    page.globalAlpha = alpha
    page.drawImage(this.renderer.domElement, 0, 0, this.width, this.height)
    page.globalAlpha = 1
  }

  dispose() {
    for (const { group } of Object.values(this.layers)) disposeTree(group)
    if (this.scene.background instanceof THREE.Texture) this.scene.background.dispose()
    this.environment.dispose()
    this.renderer.dispose()
    // The window can only keep a few of these at a time.
    this.renderer.forceContextLoss()
  }
}

function backdrop(): THREE.Texture {
  const canvas = document.createElement('canvas')
  ;[canvas.width, canvas.height] = [8, 512]
  const c = canvas.getContext('2d')!
  const fill = c.createLinearGradient(0, 0, 0, canvas.height)
  fill.addColorStop(0, SKY[0])
  fill.addColorStop(0.55, SKY[1])
  fill.addColorStop(1, SKY[2])
  c.fillStyle = fill
  c.fillRect(0, 0, canvas.width, canvas.height)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}
