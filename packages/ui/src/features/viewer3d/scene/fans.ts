// Mechanical fans: the ones the proposal puts in the walls and the ones
// already installed, in a wall or on the roof. What is installed is grey,
// answers to a click and shows a ring in the accent colour when selected. One
// the proposal turns around takes the ring of the proposed ones; one it stops
// is crossed out.

import * as THREE from 'three'
import { EXISTING_FAN_DIAMETER_CM, existingRoofSpots, existingWallSpots, fanWall, pointOnWall, roofHeight, wallNormal } from '@yuxi/ui/lib/geometry'
import { installedFanUse } from '@yuxi/ui/lib/installed-fans'
import type { ExistingVentilation, InstalledFanChange, SupplyFan } from '@yuxi/ui/lib/types'
import type { SceneContext } from './building'
import { COLOR } from './colors'
import { cylinder } from './primitives'

type FanPlace = Pick<SupplyFan, 'id' | 'wall' | 'positionM' | 'heightM' | 'diameterCm'>

const diameterOf = (v: ExistingVentilation) => v.diameterCm ?? EXISTING_FAN_DIAMETER_CM

function metal(ctx: SceneContext, color: number) {
  return new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.3, clippingPlanes: ctx.clipping })
}

/** An installed unit is part of the model: a click on any of its meshes selects it, like the openings. */
function selectWith(ctx: SceneContext, id: string, meshes: THREE.Mesh[]) {
  for (const mesh of meshes) {
    mesh.userData.id = id
    ctx.selectables.push(mesh)
  }
}

/** Two bars across a fan that is off, in its plane. */
function addCross(ctx: SceneContext, group: THREE.Group, radius: number, z: number) {
  for (const turn of [1, -1]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(radius * 2.5, radius * 0.24, radius * 0.1), metal(ctx, COLOR.heat))
    bar.rotation.z = (turn * Math.PI) / 4
    bar.position.z = z
    group.add(bar)
  }
}

/** A fan in a wall: a housing, its ring and three blades. One that blows out has a duct that comes out of the wall. */
function addWallFan(ctx: SceneContext, fan: FanPlace, { installed = false, exhaust = false, reversed = false, off = false } = {}) {
  const [nx, ny] = wallNormal(fan.wall)
  const [x, y] = pointOnWall(ctx.model, fan.wall, fan.positionM)
  const radius = Math.max(fan.diameterCm, 1) / 200
  const group = new THREE.Group()
  group.position.set(x + nx * 0.06, y + ny * 0.06, fan.heightM)
  // Discs and rings lie in the XY plane facing +Z: turn +Z towards the outside of the wall.
  group.up.set(0, 0, 1)
  group.lookAt(x + nx, y + ny, fan.heightM)
  const front = exhaust ? radius * 0.9 : 0
  const housing = new THREE.Mesh(new THREE.CircleGeometry(radius, 32), metal(ctx, COLOR.grilleSlat))
  housing.position.z = front * 0.6
  const selected = installed && ctx.selection === fan.id
  const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, radius * 0.09, 8, 40), metal(ctx, selected ? COLOR.accent : installed && !reversed ? COLOR.agedAluminium : COLOR.proposed))
  ring.position.z = front + 0.02
  group.add(housing, ring)
  for (let i = 0; i < 3; i++) {
    const blade = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.42, 16), metal(ctx, COLOR.aluminium))
    blade.scale.set(1, 0.38, 1)
    const angle = (i * 2 * Math.PI) / 3
    blade.position.set(Math.cos(angle) * radius * 0.45, Math.sin(angle) * radius * 0.45, front * 0.6 + 0.03)
    blade.rotation.z = angle
    group.add(blade)
  }
  const meshes: THREE.Mesh[] = [housing]
  if (exhaust) {
    const duct = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, front, 32, 1, true).rotateX(Math.PI / 2), metal(ctx, COLOR.agedAluminium))
    duct.position.z = front / 2
    group.add(duct)
    meshes.push(duct)
  }
  if (off) addCross(ctx, group, radius, front + radius * 0.2)
  group.userData.id = fan.id
  if (installed) selectWith(ctx, fan.id, meshes)
  ctx.group.add(group)
}

/** An exhaust fan on the roof: a round curb under a wide cap that throws the air out to the sides. */
function addRoofFan(ctx: SceneContext, id: string, [x, y]: [number, number], diameterCm: number, off: boolean) {
  const radius = Math.max(diameterCm, 1) / 200
  const height = Math.max(0.3, radius * 0.9)
  const group = new THREE.Group()
  group.position.set(x, y, roofHeight(ctx.model, x, y))
  const curb = new THREE.Mesh(cylinder(radius, radius * 1.15, height, 28), metal(ctx, COLOR.agedAluminium))
  curb.position.z = height / 2
  const cap = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.45, 28, 12, 0, 2 * Math.PI, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1, 0.45), metal(ctx, COLOR.aluminium))
  cap.position.z = height + radius * 0.12
  group.add(curb, cap)
  if (off) addCross(ctx, group, radius, height + radius * 0.85)
  if (ctx.selection === id) {
    const marker = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.6, 0.035, 8, 32), new THREE.MeshBasicMaterial({ color: COLOR.accent }))
    marker.position.z = 0.1
    group.add(marker)
  }
  selectWith(ctx, id, [curb, cap])
  ctx.group.add(group)
}

/** The supply fans of the proposal. Proposals shared before they existed come without the list. */
export function addProposedFans(ctx: SceneContext, fans: SupplyFan[] | undefined) {
  for (const fan of fans ?? []) if (!ctx.model.walls[fan.wall].partyWall) addWallFan(ctx, fan)
}

/** Fans already installed, each unit where it was placed and working as the proposal leaves it (`changes`). One nobody placed is not drawn; on a party wall it is a data error the editor reports. */
export function addInstalledFans(ctx: SceneContext, changes?: InstalledFanChange[]) {
  for (const item of ctx.model.existingVentilation) {
    const use = installedFanUse(item, changes)
    const [reversed, off] = [use === 'blows_in', use === 'suspended']
    const wall = fanWall(item)
    if (wall && !ctx.model.walls[wall].partyWall) {
      for (const spot of existingWallSpots(ctx.model, item)) addWallFan(ctx, { id: item.id, wall, ...spot, diameterCm: diameterOf(item) }, { installed: true, exhaust: item.kind === 'exhaust_fan' && !reversed, reversed, off })
    }
    if (item.kind === 'exhaust_fan' && item.onRoof) for (const place of existingRoofSpots(ctx.model, item)) addRoofFan(ctx, item.id, place, diameterOf(item), off)
  }
}
