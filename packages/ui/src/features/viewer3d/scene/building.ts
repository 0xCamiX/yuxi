// Parametric building: floor, walls that follow the roof line, openings, the
// roof (also as the heat source it is), ceiling and heat sources, rebuilt from
// the model on every change.

import * as THREE from 'three'
import { EXISTING_SUPPLY_DIAMETER_CM, existingSupplySpots, isHipped, pointOnWall, ridgeExtent, roofHeight, spanAndRidge, wallLength, wallNormal, WALLS } from '@yuxi/ui/lib/geometry'
import type { BuildingModel, Opening, Proposal, Scenario, SupplyFan, WallId } from '@yuxi/ui/lib/types'
import type { RoofReadings } from '../contract'
import { COLOR, LABEL, PALETTE, ROOF_TONE, type Ink } from './colors'
import { addHeatPlume, pulseBox, type Animator } from './heat-plume'
import { makeLabel, outline, quad, triangles } from './primitives'

/** What every scene module needs to add its part of the building. */
export interface SceneContext {
  group: THREE.Group
  model: BuildingModel
  /** Reference length of the scene: the largest of length, width and twice the height. */
  size: number
  clipping: THREE.Plane[]
  /** Meshes that answer to a click; `userData.id` holds the element id. */
  selectables: THREE.Object3D[]
  selection: string | null
  /** AI elements below this confidence are drawn in amber. */
  confidenceThreshold: number
  ink: Ink
  /** Collects what moves on every frame (the warm air over the heat sources); absent, nothing is animated. */
  animators?: Animator[]
}

export interface BuildingOptions {
  proposal?: Proposal | null
  scenario?: Scenario | null
  /** Opaque roof; otherwise a faint shell that lets the interior show. */
  roofVisible: boolean
  wallLabel: (wall: WallId, partyWall: boolean) => string
  /** The roof as a heat source; its labels arrive formatted. */
  roof?: (RoofReadings & { aboveLabel: string | null; belowLabel: string | null }) | null
  /** Second line of a heat source's label (its power or its temperature), by source id. */
  heatLabel?: (id: string) => string | null
  /** Heat sources and ceiling grilles answer to a drag over the plan. */
  movable?: boolean
  /** Heat sources' labels: full, short (id and heat; the selected one in full) or only on the selected source. */
  heatLabels?: HeatLabels
  /** Heat each source releases, in kW by source id, for the warm air rising off it; null hides it. */
  heatKw?: ((id: string) => number | null) | null
  /** The warm air is drawn as a column over each source; false where the flow field carries it as particles. */
  heatPlume?: boolean
}

/** How the heat sources' labels show: at the size of the building, small, or only on the selected one. */
export type HeatLabels = 'large' | 'small' | 'hidden'


/** Temperature rise of the roof over the outdoor air that reads as the hot end of the scale. */
const ROOF_SCALE_SPAN_C = 35
/** Heat flux drawn with the longest arrows. */
const ROOF_FLUX_FULL_WM2 = 200

/** Colour of a roof on the particle scale: blue at the outdoor temperature, red some 35 °C above it. */
function roofHeatColor(aboveC: number, outdoorC: number): THREE.Color {
  const t = Math.min(Math.max((aboveC - outdoorC) / ROOF_SCALE_SPAN_C, 0), 1) * (PALETTE.length - 1)
  const i = Math.min(Math.floor(t), PALETTE.length - 2)
  return PALETTE[i].clone().lerp(PALETTE[i + 1], t - i)
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

/** Floor slab and a reference grid with a line every 5 m. */
function addGround({ group, model, size, ink }: SceneContext) {
  const { lengthM: length, widthM: width } = model.envelope
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(length, width), new THREE.MeshStandardMaterial({ color: COLOR.floor, roughness: 1 }))
  floor.position.set(length / 2, width / 2, 0)
  group.add(floor)
  const side = Math.ceil((size * 2.4) / 10) * 10
  const grid = new THREE.GridHelper(side, side / 5, ink.gridMajor, ink.gridMinor)
  grid.rotation.x = Math.PI / 2
  grid.position.set(length / 2, width / 2, -0.02)
  group.add(grid)
}

/** Walls whose top edge follows the roof (gable ends included). */
function addWalls({ group, model, size, clipping }: SceneContext, wallLabel: BuildingOptions['wallLabel']) {
  const segments = 24
  for (const id of WALLS) {
    const length = wallLength(model, id)
    const base: THREE.Vector3[] = []
    const top: THREE.Vector3[] = []
    for (let i = 0; i <= segments; i++) {
      const [x, y] = pointOnWall(model, id, (length * i) / segments)
      base.push(v(x, y, 0))
      top.push(v(x, y, roofHeight(model, x, y)))
    }
    const vertices: THREE.Vector3[] = []
    for (let i = 0; i < segments; i++) vertices.push(base[i], base[i + 1], top[i + 1], base[i], top[i + 1], top[i])
    const partyWall = model.walls[id].partyWall
    group.add(
      new THREE.Mesh(
        triangles(vertices),
        new THREE.MeshStandardMaterial({
          color: partyWall ? COLOR.partyWall : COLOR.wall, transparent: true, opacity: partyWall ? 0.62 : 0.36,
          side: THREE.DoubleSide, depthWrite: false, roughness: 1, clippingPlanes: clipping,
        }),
      ),
    )
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([base[0], ...top, base[segments], base[0]]), new THREE.LineBasicMaterial({ color: COLOR.edge, clippingPlanes: clipping })))
    const [mx, my] = pointOnWall(model, id, length / 2)
    const [nx, ny] = wallNormal(id)
    const label = makeLabel(wallLabel(id, partyWall), LABEL.wall, size * 0.045)
    label.position.set(mx + nx * size * 0.06, my + ny * size * 0.06, 0.4)
    group.add(label)
  }
}

function openingColor(opening: Opening, proposed: boolean): number {
  if (proposed) return COLOR.proposed
  if (opening.kind === 'window') return COLOR.window
  return opening.kind === 'door' || opening.kind === 'gate' ? COLOR.door : COLOR.louver
}

/** An existing opening or a proposed louver, drawn just outside its wall. */
function addOpening(ctx: SceneContext, opening: Opening, proposed: boolean, scenario: Scenario | null | undefined) {
  const { group, model, clipping, selectables, selection, confidenceThreshold, ink } = ctx
  const [nx, ny] = wallNormal(opening.wall)
  const corner = (position: number, z: number, out: number) => {
    const [x, y] = pointOnWall(model, opening.wall, position)
    return v(x + nx * out, y + ny * out, z)
  }
  const [left, right] = [opening.positionM - opening.widthM / 2, opening.positionM + opening.widthM / 2]
  const [bottom, top] = [opening.sillHeightM, opening.sillHeightM + opening.heightM]
  const corners = (out: number, margin: number) => [
    corner(left - margin, bottom - margin, out), corner(right + margin, bottom - margin, out),
    corner(right + margin, top + margin, out), corner(left - margin, top + margin, out),
  ]
  // The more it lets air through in this scenario, the more solid it looks.
  const openState = proposed ? 1 : (scenario?.openingStates?.[opening.id] ?? 1)
  const opacity = Math.min(Math.max(0.3 + 0.55 * openState * opening.openableFraction, 0.3), 0.85)
  const panel = new THREE.Mesh(
    quad(corners(0.04, 0)),
    new THREE.MeshStandardMaterial({ color: openingColor(opening, proposed), transparent: true, opacity, side: THREE.DoubleSide, roughness: 0.6, clippingPlanes: clipping }),
  )
  panel.userData.id = opening.id
  group.add(panel)
  if (!proposed) selectables.push(panel)

  const uncertain = !proposed && opening.origin === 'ai' && (opening.confidence < confidenceThreshold || opening.pendingFields.length > 0)
  const selected = selection === opening.id
  group.add(outline(corners(0.05, 0), selected ? COLOR.accent : uncertain ? COLOR.warning : ink.frame, clipping))
  if (uncertain || selected) {
    group.add(
      new THREE.Mesh(
        quad(corners(0.03, 0.18)),
        new THREE.MeshBasicMaterial({ color: selected ? COLOR.accent : COLOR.warning, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false, clippingPlanes: clipping }),
      ),
    )
  }
}

/** A supply fan: a housing on the wall, its ring and three blades. The proposal's ring is green; an installed one's is grey. */
function addSupplyFan({ group, model, clipping, selectables }: SceneContext, fan: Pick<SupplyFan, 'id' | 'wall' | 'positionM' | 'heightM' | 'diameterCm'>, installed = false) {
  const [nx, ny] = wallNormal(fan.wall)
  const [x, y] = pointOnWall(model, fan.wall, fan.positionM)
  const radius = Math.max(fan.diameterCm, 1) / 200
  const fanGroup = new THREE.Group()
  fanGroup.position.set(x + nx * 0.06, y + ny * 0.06, fan.heightM)
  // Discs and rings lie in the XY plane facing +Z: turn +Z towards the outside of the wall.
  fanGroup.up.set(0, 0, 1)
  fanGroup.lookAt(x + nx, y + ny, fan.heightM)
  const material = (color: number) => new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.3, clippingPlanes: clipping })
  const housing = new THREE.Mesh(new THREE.CircleGeometry(radius, 32), material(COLOR.grilleSlat))
  fanGroup.add(housing)
  const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, radius * 0.09, 8, 40), material(installed ? COLOR.agedAluminium : COLOR.proposed))
  ring.position.z = 0.02
  fanGroup.add(ring)
  for (let i = 0; i < 3; i++) {
    const blade = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.42, 16), material(COLOR.aluminium))
    blade.scale.set(1, 0.38, 1)
    const angle = (i * 2 * Math.PI) / 3
    blade.position.set(Math.cos(angle) * radius * 0.45, Math.sin(angle) * radius * 0.45, 0.03)
    blade.rotation.z = angle
    fanGroup.add(blade)
  }
  fanGroup.userData.id = fan.id
  // An installed one is part of the model: a click selects it, like the openings.
  if (installed) {
    housing.userData.id = fan.id
    selectables.push(housing)
  }
  group.add(fanGroup)
}

/** Roof surface: a strip mesh over the height function, plus its edges. */
function addRoof({ group, model, clipping }: SceneContext, visible: boolean, coated: boolean, readings: BuildingOptions['roof']) {
  const [span, ridge] = spanAndRidge(model)
  const { shape } = model.roof
  const strips = shape === 'arched' ? 20 : shape === 'gable' ? 2 : 1
  const toPlan = (s: number, t: number): [number, number] => (model.roof.ridgeAxis === 'length' ? [t, s] : [s, t])
  const rows: THREE.Vector3[][] = []
  for (let i = 0; i <= strips; i++) {
    rows.push(
      [0, ridge].map((t) => {
        const [x, y] = toPlan((span * i) / strips, t)
        return v(x, y, roofHeight(model, x, y) + 0.03)
      }),
    )
  }
  const vertices: THREE.Vector3[] = []
  const edges: THREE.Vector3[] = []
  if (isHipped(model)) {
    // Flat slopes: two sides up to the ridge and one or two triangular ends.
    const [lo, hi] = ridgeExtent(model)
    const at = (s: number, t: number) => {
      const [x, y] = toPlan(s, t)
      return v(x, y, roofHeight(model, x, y) + 0.03)
    }
    const mid = span / 2
    const [a0, a1, b0, b1, r0, r1] = [at(0, 0), at(0, ridge), at(span, 0), at(span, ridge), at(mid, lo), at(mid, hi)]
    vertices.push(a0, a1, r1, a0, r1, r0, b0, r0, r1, b0, r1, b1, a1, b1, r1)
    if (model.roof.shape === 'hip') vertices.push(a0, r0, b0)
    else vertices.push(a0, b0, r0) // The gable end stays a straight edge over its wall.
    edges.push(a0, a1, a1, b1, b1, b0, b0, a0, r0, r1, a1, r1, b1, r1)
    if (model.roof.shape === 'hip') edges.push(a0, r0, b0, r0)
  } else {
    for (let i = 0; i < strips; i++) vertices.push(rows[i][0], rows[i + 1][0], rows[i + 1][1], rows[i][0], rows[i + 1][1], rows[i][1])
    for (let i = 0; i <= strips; i += shape === 'arched' ? strips / 2 : 1) edges.push(rows[i][0], rows[i][1])
    for (let i = 0; i < strips; i++) edges.push(rows[i][0], rows[i + 1][0], rows[i][1], rows[i + 1][1])
  }
  const translucent = model.roof.material === 'polycarbonate'
  // With readings the roof takes its colour from its temperature; a coated one without them looks painted.
  const heat = readings && readings.aboveC !== null && readings.outdoorC !== null ? roofHeatColor(readings.aboveC, readings.outdoorC) : null
  const color = heat ?? (coated ? COLOR.coated : translucent ? COLOR.polycarbonate : ROOF_TONE[model.roof.tone])
  const faint = heat ? 0.42 : coated ? 0.3 : 0.14
  group.add(
    new THREE.Mesh(
      triangles(vertices),
      new THREE.MeshStandardMaterial({
        color, transparent: true, opacity: visible ? (translucent && !heat ? 0.7 : 0.93) : faint,
        side: THREE.DoubleSide, depthWrite: visible, roughness: 0.9, clippingPlanes: clipping,
      }),
    ),
  )
  group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(edges), new THREE.LineBasicMaterial({ color: COLOR.edge, clippingPlanes: clipping })))
}

/** Highest point of the roof nearest to the middle of the plan. */
function roofTop(model: BuildingModel): [number, number, number] {
  const { lengthM: length, widthM: width } = model.envelope
  const [x, y]: [number, number] = model.roof.shape === 'mono_pitch' ? (model.roof.ridgeAxis === 'length' ? [length / 2, width] : [length, width / 2]) : [length / 2, width / 2]
  return [x, y, roofHeight(model, x, y)]
}

/**
 * The roof as a heat source: a probe on top and one right below at its
 * highest part, each with its reading, and arrows for the heat it sends down.
 */
function addRoofReadings({ group, model, size }: SceneContext, readings: NonNullable<BuildingOptions['roof']>) {
  const [x, y, top] = roofTop(model)
  // On a mono-pitch roof the top is on a wall: the probes step inside.
  const inset = model.roof.shape === 'mono_pitch' ? Math.min(1, size * 0.04) : 0
  const [px, py] = model.roof.ridgeAxis === 'length' ? [x, y - inset] : [x - inset, y]
  const gap = Math.max(0.35, size * 0.022)
  const probe = (z: number, label: string | null, lift: number) => {
    if (!label) return
    const dot = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.09, size * 0.007), 16, 12), new THREE.MeshBasicMaterial({ color: COLOR.probe, depthTest: false }))
    dot.position.set(px, py, z)
    dot.renderOrder = 9
    group.add(dot)
    const text = makeLabel(label, LABEL.probe, size * 0.034)
    text.position.set(px, py, z + lift)
    group.add(text)
  }
  probe(top + gap, readings.aboveLabel, size * 0.035)
  probe(top - gap, readings.belowLabel, -size * 0.035)

  const flux = readings.heatFluxWm2 ?? 0
  if (flux <= 5) return
  const { lengthM: length, widthM: width } = model.envelope
  const reach = Math.max(0.5, Math.min(flux / ROOF_FLUX_FULL_WM2, 1) * Math.min(1.8, 0.3 * model.envelope.eaveHeightM))
  const down = v(0, 0, -1)
  for (const fx of [0.2, 0.5, 0.8]) {
    for (const fy of [0.28, 0.72]) {
      const [ax, ay] = [length * fx, width * fy]
      group.add(new THREE.ArrowHelper(down, v(ax, ay, roofHeight(model, ax, ay) - 0.12), reach, COLOR.heat, reach * 0.32, reach * 0.16))
    }
  }
}

/** Slats of a grille are drawn about this far apart (m). */
const GRILLE_SLAT_GAP_M = 0.12

/**
 * The ceiling and the grilles drawn in it: each a slatted panel of its own
 * size where the air of the room rises to the attic. In the editor they are
 * dragged over the ceiling.
 */
function addCeiling({ group, model, clipping, selectables, selection }: SceneContext, movable: boolean) {
  const { ceiling } = model.roof
  if (!ceiling.exists || ceiling.heightM <= 0) return
  const { lengthM: length, widthM: width } = model.envelope
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(length, width),
    new THREE.MeshStandardMaterial({ color: COLOR.ceiling, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false, clippingPlanes: clipping }),
  )
  plane.position.set(length / 2, width / 2, ceiling.heightM)
  group.add(plane)

  // Grilles only connect the room with the attic when the ceiling says so.
  if (ceiling.connection !== 'grilles') return
  // The snapshot of a link shared before grilles could be drawn has no list.
  for (const grille of ceiling.grilles ?? []) {
    const [l, w] = [Math.max(grille.lengthM, 0.05), Math.max(grille.widthM, 0.05)]
    // A hair above the ceiling, so the two surfaces do not fight for the same depth.
    const z = ceiling.heightM + 0.02
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(l, w), new THREE.MeshStandardMaterial({ color: COLOR.grille, roughness: 0.8, side: THREE.DoubleSide, clippingPlanes: clipping }))
    panel.position.set(grille.xM, grille.yM, z)
    panel.userData.id = grille.id
    // The centre may travel as far as the grille stays inside the plan.
    if (movable) panel.userData.movable = { x: grille.xM, y: grille.yM, bounds: [Math.min(l / 2, length / 2), Math.max(length - l / 2, length / 2), Math.min(w / 2, width / 2), Math.max(width - w / 2, width / 2)] }
    group.add(panel)
    selectables.push(panel)

    const [x0, x1, y0, y1] = [grille.xM - l / 2, grille.xM + l / 2, grille.yM - w / 2, grille.yM + w / 2]
    const slats: THREE.Vector3[] = []
    // Slats run along the longer side.
    const alongX = l >= w
    const count = Math.min(Math.max(Math.round((alongX ? w : l) / GRILLE_SLAT_GAP_M), 2), 24)
    for (let i = 1; i < count; i++) {
      const t = i / count
      if (alongX) slats.push(v(x0, y0 + t * w, z + 0.01), v(x1, y0 + t * w, z + 0.01))
      else slats.push(v(x0 + t * l, y0, z + 0.01), v(x0 + t * l, y1, z + 0.01))
    }
    group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(slats), new THREE.LineBasicMaterial({ color: COLOR.grilleSlat, clippingPlanes: clipping })))
    const selected = selection === grille.id
    const margin = selected ? 0.08 : 0
    group.add(outline([v(x0 - margin, y0 - margin, z + 0.01), v(x1 + margin, y0 - margin, z + 0.01), v(x1 + margin, y1 + margin, z + 0.01), v(x0 - margin, y1 + margin, z + 0.01)], selected ? COLOR.accent : COLOR.grilleSlat, clipping))
  }
}

/**
 * Heat sources with a known position: a red box of their own size, with their
 * name and what they release. In the editor they are dragged over the floor.
 */
function addHeatSources({ group, model, size, selectables, selection, confidenceThreshold, clipping, animators }: SceneContext, heatLabel: BuildingOptions['heatLabel'], movable: boolean, labels: HeatLabels, heatKw: BuildingOptions['heatKw'], plume: boolean) {
  const { lengthM: planLength, widthM: planWidth } = model.envelope
  for (const source of model.heatSources) {
    if (source.xM === null || source.yM === null) continue
    const [l, w, h] = [Math.max(source.lengthM, 0.1), Math.max(source.widthM, 0.1), Math.max(source.heightM, 0.1)]
    const centre = v(source.xM, source.yM, Math.max(source.zM, 0) + h / 2)
    const box = new THREE.Mesh(new THREE.BoxGeometry(l, w, h), new THREE.MeshStandardMaterial({ color: COLOR.heat, emissive: COLOR.heat, emissiveIntensity: 0.25, transparent: true, opacity: 0.88, roughness: 0.6 }))
    box.position.copy(centre)
    box.userData.id = source.id
    // The centre may travel as far as the box stays inside the plan.
    if (movable) box.userData.movable = { x: source.xM, y: source.yM, bounds: [Math.min(l / 2, planLength / 2), Math.max(planLength - l / 2, planLength / 2), Math.min(w / 2, planWidth / 2), Math.max(planWidth - w / 2, planWidth / 2)] }
    group.add(box)
    selectables.push(box)
    const kw = heatKw?.(source.id) ?? null
    if (animators && kw !== null && kw > 0) {
      // The air rises as high as the roof over the source lets it.
      const column = plume ? addHeatPlume(group, source, kw, roofHeight(model, source.xM, source.yM) - 0.2, clipping) : null
      if (column) animators.push(column)
      animators.push(pulseBox(box, Math.min(1, Math.sqrt(kw / 60))))
    }
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(l, w, h)), new THREE.LineBasicMaterial({ color: COLOR.heatEdge }))
    edges.position.copy(centre)
    group.add(edges)
    const selected = selection === source.id
    const uncertain = source.origin === 'ai' && source.confidence < confidenceThreshold
    if (selected || uncertain) {
      const halo = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(l + 0.3, w + 0.3, h + 0.3)), new THREE.LineBasicMaterial({ color: selected ? COLOR.accent : COLOR.warning }))
      halo.position.copy(centre)
      group.add(halo)
    }
    if (labels === 'hidden' && !selected) continue
    const detail = heatLabel?.(source.id)
    // Small labels carry only the id and the heat, so neighbours do not cover each other; the selected source keeps its full name.
    const short = labels === 'small' && !selected
    const height = short ? Math.min(size * 0.032, Math.max(0.45, size * 0.022)) : size * 0.032
    const name = makeLabel([short ? source.id : source.description || source.id, detail].filter(Boolean).join(' · '), LABEL.heat, height)
    name.position.set(source.xM, source.yM, centre.z + h / 2 + Math.max(0.3, height))
    group.add(name)
  }
}

/** Adds the whole building shell to `ctx.group`. */
export function addBuilding(ctx: SceneContext, options: BuildingOptions) {
  addGround(ctx)
  addWalls(ctx, options.wallLabel)
  // An opening on a party wall is a data error the editor reports; it is not drawn.
  for (const opening of ctx.model.openings) if (!ctx.model.walls[opening.wall].partyWall) addOpening(ctx, opening, false, options.scenario)
  for (const louver of options.proposal?.inletLouvers ?? []) addOpening(ctx, louver, true, options.scenario)
  // Proposals shared before supply fans existed come without the list.
  for (const fan of options.proposal?.supplyFans ?? []) if (!ctx.model.walls[fan.wall].partyWall) addSupplyFan(ctx, fan)
  // Supply fans already installed, each unit where it was placed (spread along its wall when not recorded).
  for (const v of ctx.model.existingVentilation) {
    if (v.kind !== 'supply_fan' || !v.wall || ctx.model.walls[v.wall].partyWall) continue
    const wall = v.wall
    existingSupplySpots(ctx.model, v).forEach((spot) => addSupplyFan(ctx, { id: v.id, wall, ...spot, diameterCm: v.diameterCm ?? EXISTING_SUPPLY_DIAMETER_CM }, true))
  }
  addRoof(ctx, options.roofVisible, !!options.proposal?.roofCoating, options.roof)
  if (options.roof) addRoofReadings(ctx, options.roof)
  addCeiling(ctx, !!options.movable)
  addHeatSources(ctx, options.heatLabel, !!options.movable, options.heatLabels ?? 'small', options.heatKw, options.heatPlume ?? true)
}
