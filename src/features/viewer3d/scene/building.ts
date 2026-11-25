// Parametric building: floor, walls that follow the roof line, openings, roof,
// ceiling and heat sources, rebuilt from the model on every change.

import * as THREE from 'three'
import { pointOnWall, roofHeight, spanAndRidge, wallLength, wallNormal, WALLS } from '@/lib/geometry'
import type { BuildingModel, Opening, Proposal, Scenario, WallId } from '@/lib/types'
import { COLOR, LABEL, ROOF_TONE, type Ink } from './colors'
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
}

export interface BuildingOptions {
  proposal?: Proposal | null
  scenario?: Scenario | null
  /** Opaque roof; otherwise a faint shell that lets the interior show. */
  roofVisible: boolean
  wallLabel: (wall: WallId, partyWall: boolean) => string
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

/** Roof surface: a strip mesh over the height function, plus its edges. */
function addRoof({ group, model, clipping }: SceneContext, visible: boolean) {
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
  for (let i = 0; i < strips; i++) vertices.push(rows[i][0], rows[i + 1][0], rows[i + 1][1], rows[i][0], rows[i + 1][1], rows[i][1])
  const translucent = model.roof.material === 'polycarbonate'
  group.add(
    new THREE.Mesh(
      triangles(vertices),
      new THREE.MeshStandardMaterial({
        color: translucent ? COLOR.polycarbonate : ROOF_TONE[model.roof.tone], transparent: true, opacity: visible ? (translucent ? 0.7 : 0.93) : 0.14,
        side: THREE.DoubleSide, depthWrite: visible, roughness: 0.9, clippingPlanes: clipping,
      }),
    ),
  )
  const edges: THREE.Vector3[] = []
  for (let i = 0; i <= strips; i += shape === 'arched' ? strips / 2 : 1) edges.push(rows[i][0], rows[i][1])
  for (let i = 0; i < strips; i++) edges.push(rows[i][0], rows[i + 1][0], rows[i][1], rows[i + 1][1])
  group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(edges), new THREE.LineBasicMaterial({ color: COLOR.edge, clippingPlanes: clipping })))
}

function addCeiling({ group, model, clipping }: SceneContext) {
  const { ceiling } = model.roof
  if (!ceiling.exists || ceiling.heightM <= 0) return
  const { lengthM: length, widthM: width } = model.envelope
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(length, width),
    new THREE.MeshStandardMaterial({ color: COLOR.ceiling, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false, clippingPlanes: clipping }),
  )
  plane.position.set(length / 2, width / 2, ceiling.heightM)
  group.add(plane)
}

/** Heat sources with a known position, as a labelled box on the floor. */
function addHeatSources({ group, model, size, selectables, selection, confidenceThreshold }: SceneContext) {
  for (const source of model.heatSources) {
    if (source.xM === null || source.yM === null) continue
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 1.2), new THREE.MeshStandardMaterial({ color: COLOR.heat, transparent: true, opacity: 0.85 }))
    box.position.set(source.xM, source.yM, 0.6)
    box.userData.id = source.id
    group.add(box)
    selectables.push(box)
    const selected = selection === source.id
    const uncertain = source.origin === 'ai' && source.confidence < confidenceThreshold
    if (selected || uncertain) {
      const halo = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.5, 1.5, 1.5)), new THREE.LineBasicMaterial({ color: selected ? COLOR.accent : COLOR.warning }))
      halo.position.set(source.xM, source.yM, 0.75)
      group.add(halo)
    }
    const name = makeLabel(source.description || source.id, LABEL.heat, size * 0.032)
    name.position.set(source.xM, source.yM, 1.9)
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
  addRoof(ctx, options.roofVisible)
  addCeiling(ctx)
  addHeatSources(ctx)
}
