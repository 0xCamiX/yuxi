// Small three.js helpers shared by the scene modules. Z points up and the
// coordinates are the model's (metres), so nothing is converted between the
// core and the scene.

import * as THREE from 'three'
import { LABEL } from './colors'

/** Frees the GPU resources of everything under `root` and empties it. */
export function disposeTree(root: THREE.Object3D) {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    mesh.geometry?.dispose()
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined
    for (const m of Array.isArray(material) ? material : material ? [material] : []) {
      ;(m as THREE.SpriteMaterial).map?.dispose()
      m.dispose()
    }
  })
  root.clear()
}

const LABEL_FONT = '600 44px "Geist Variable", -apple-system, "Segoe UI", sans-serif'

/** Text on a rounded plate that always faces the camera. `height` is in metres. */
export function makeLabel(text: string, color: string, height: number): THREE.Sprite {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  ctx.font = LABEL_FONT
  const width = Math.ceil(ctx.measureText(text).width) + 28
  canvas.width = width
  canvas.height = 64
  // Resizing the canvas resets its state.
  ctx.font = LABEL_FONT
  ctx.fillStyle = LABEL.plate
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') ctx.roundRect(0, 0, width, 64, 14)
  else ctx.rect(0, 0, width, 64)
  ctx.fill()
  ctx.fillStyle = color
  ctx.textBaseline = 'middle'
  ctx.fillText(text, 14, 34)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }))
  sprite.scale.set((height * width) / 64, height, 1)
  sprite.renderOrder = 10
  // Marked so a host can make every label smaller or larger at once.
  sprite.userData.label = true
  return sprite
}

/** Two triangles over four corners given in order. */
export function quad(p: THREE.Vector3[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([p[0], p[1], p[2], p[0], p[2], p[3]].flatMap((v) => [v.x, v.y, v.z]), 3))
  geometry.computeVertexNormals()
  return geometry
}

/** Triangles from a flat list of vertices. */
export function triangles(vertices: THREE.Vector3[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices.flatMap((v) => [v.x, v.y, v.z]), 3))
  geometry.computeVertexNormals()
  return geometry
}

export function outline(points: THREE.Vector3[], color: number, clippingPlanes: THREE.Plane[] = []): THREE.LineLoop {
  return new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color, clippingPlanes }))
}

/** Cylinder with its axis pointing up (three.js builds them lying along Y). */
export function cylinder(radiusTop: number, radiusBottom: number, height: number, sides = 20): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(radiusTop, radiusBottom, height, sides).rotateX(Math.PI / 2)
}
