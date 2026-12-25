// What helps read the scene: a human figure for scale, dimension lines, the
// north arrow and the wind arrow of the scenario. All text arrives already
// formatted in the user's language and units.

import * as THREE from 'three'
import { bearingVector, maxHeight, ridgeExtent } from '@yuxi/ui/lib/geometry'
import type { Scenario } from '@yuxi/ui/lib/types'
import { PERSON_HEIGHT_M } from '../contract'
import type { SceneContext } from './building'
import { COLOR, LABEL } from './colors'
import { cylinder, makeLabel } from './primitives'

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

/** A 1.70 m person, to read the scale at a glance. */
function personFigure(): THREE.Group {
  const figure = new THREE.Group()
  const material = new THREE.MeshStandardMaterial({ color: COLOR.person, roughness: 0.85 })
  const part = (geometry: THREE.BufferGeometry, x: number, z: number, flatten = 1) => {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(x, 0, z)
    mesh.scale.y = flatten
    figure.add(mesh)
  }
  for (const side of [-1, 1]) {
    part(cylinder(0.068, 0.055, 0.82, 10), side * 0.09, 0.41) // leg
    part(cylinder(0.045, 0.04, 0.58, 8), side * 0.21, 1.14) // arm
  }
  part(cylinder(0.16, 0.125, 0.62, 14), 0, 1.13, 0.62) // torso
  part(new THREE.SphereGeometry(0.105, 16, 12), 0, PERSON_HEIGHT_M - 0.105) // head
  return figure
}

/** The figure stands in front of facade A, with its height labelled. */
export function addPerson({ group, model, size }: SceneContext, heightLabel: string) {
  const length = model.envelope.lengthM
  const [x, y] = [Math.min(Math.max(length * 0.22, 0.8), length - 0.8), -Math.max(1.4, size * 0.035)]
  const figure = personFigure()
  figure.position.set(x, y, 0)
  group.add(figure)
  const label = makeLabel(heightLabel, LABEL.person, size * 0.03)
  label.position.set(x, y, PERSON_HEIGHT_M + size * 0.028)
  group.add(label)
}

/** Dimension lines for the length, the width, the eave height and the highest point. */
export function addDimensions({ group, model, size, ink }: SceneContext, formatLength: (metres: number, digits: number) => string) {
  const { lengthM: length, widthM: width, eaveHeightM: eave } = model.envelope
  const top = maxHeight(model)
  const lines: THREE.Vector3[] = []
  const dimension = (a: THREE.Vector3, b: THREE.Vector3, outward: THREE.Vector3, distance: number, text: string) => {
    const [a2, b2] = [a.clone().addScaledVector(outward, distance), b.clone().addScaledVector(outward, distance)]
    const tick = outward.clone().multiplyScalar(size * 0.012)
    // Extension lines from the building, the dimension line and its end ticks.
    lines.push(a.clone().addScaledVector(outward, size * 0.01), a2.clone().add(tick), b.clone().addScaledVector(outward, size * 0.01), b2.clone().add(tick), a2, b2)
    const along = b.clone().sub(a).normalize().multiplyScalar(size * 0.008)
    for (const end of [a2, b2]) lines.push(end.clone().sub(tick).sub(along), end.clone().add(tick).add(along))
    const label = makeLabel(text, LABEL.dimension, size * 0.034)
    label.position.copy(a2).lerp(b2, 0.5).addScaledVector(outward, size * 0.03)
    group.add(label)
  }
  dimension(v(0, 0, 0), v(length, 0, 0), v(0, -1, 0), size * 0.1, formatLength(length, 1))
  dimension(v(0, 0, 0), v(0, width, 0), v(-1, 0, 0), size * 0.09, formatLength(width, 1))
  dimension(v(0, 0, 0), v(0, 0, eave), v(-1, -1, 0).normalize(), size * 0.045, formatLength(eave, 2))
  if (top > eave + 0.05) {
    // The highest point is dimensioned on the wall where the roof reaches it.
    const symmetric = model.roof.shape === 'gable' || model.roof.shape === 'arched'
    const alongLength = model.roof.ridgeAxis === 'length'
    const [x, y, outward]: [number, number, THREE.Vector3] = model.roof.shape === 'half_hip'
      ? // Three slopes: the gable end left standing is where the ridge starts (wall D or A).
        alongLength ? [0, width / 2, v(-1, 0, 0)] : [length / 2, 0, v(0, -1, 0)]
      : model.roof.shape === 'hip'
        ? // Four slopes: no wall reaches the top; dimensioned at the start of the ridge.
          alongLength ? [ridgeExtent(model)[0], width / 2, v(-1, 0, 0)] : [length / 2, ridgeExtent(model)[0], v(0, -1, 0)]
        : !symmetric
      ? [length, width, v(1, 1, 0).normalize()]
      : model.roof.ridgeAxis === 'length'
        ? [length, width / 2, v(1, 0, 0)]
        : [length / 2, width, v(0, 1, 0)]
    dimension(v(x, y, 0), v(x, y, top), outward, size * 0.05, formatLength(top, 2))
  }
  group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(lines), new THREE.LineBasicMaterial({ color: ink.dimension })))
}

/** North arrow on the ground, off the front-left corner. */
export function addNorth({ group, model, size, ink }: SceneContext, label: string) {
  const [x, y] = bearingVector(0, model.envelope.wallAAzimuthDeg)
  const direction = v(x, y, 0)
  // Its middle is where it turns, so it stays off the corner whatever way the north is.
  const origin = v(-size * 0.13, -size * 0.13, 0.05).addScaledVector(direction, -size * 0.05)
  group.add(new THREE.ArrowHelper(direction, origin, size * 0.1, ink.north, size * 0.035, size * 0.022))
  const letter = makeLabel(label, LABEL.north, size * 0.034)
  letter.position.copy(origin).addScaledVector(direction, size * 0.13)
  group.add(letter)
}

/** Wind arrow above the building. The wind blows from its bearing, so the arrow points the opposite way. */
export function addWind({ group, model, size }: SceneContext, scenario: Scenario, label: string) {
  if (!(scenario.windKmh > 0.05)) return
  const { lengthM: length, widthM: width } = model.envelope
  const [x, y] = bearingVector(scenario.windDirectionDeg + 180, model.envelope.wallAAzimuthDeg)
  const direction = v(x, y, 0)
  // The arrow ends just before the walls, on the side the wind comes from, so that it fits in the default framing.
  const toWall = Math.min(length / 2 / Math.max(Math.abs(x), 1e-6), width / 2 / Math.max(Math.abs(y), 1e-6))
  const from = v(length / 2, width / 2, maxHeight(model) + size * 0.03).addScaledVector(direction, -(toWall + 0.2 * size))
  group.add(new THREE.ArrowHelper(direction, from, size * 0.18, COLOR.wind, size * 0.05, size * 0.034))
  const text = makeLabel(label, LABEL.wind, size * 0.036)
  // Over the head of the arrow, the end closest to the building: over the tail it would run off the view.
  text.position.copy(from).addScaledVector(direction, size * 0.17).add(v(0, 0, size * 0.06))
  group.add(text)
}
