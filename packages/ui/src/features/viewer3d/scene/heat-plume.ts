// Warm air rising off each heat source: a soft column of glowing points that
// climb from the top of the box, spread and fade as they cool. The more heat a
// source gives off, the denser, faster and taller its column. Illustrative:
// the flow field shows where the air really goes.

import * as THREE from 'three'
import type { HeatSource } from '@yuxi/ui/lib/types'

/** Steps the plume by `dt` seconds of wall-clock time. */
export type Animator = (dt: number) => void

const HOT = new THREE.Color(0xff6a1a)
const WARM = new THREE.Color(0xffc15c)

/**
 * A round, soft sprite so the points read as wisps, not squares. One per
 * plume: the scene disposes its textures on every rebuild, so a shared one
 * would be gone after the first.
 */
function softDot(): THREE.Texture {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')
  if (g) {
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    grad.addColorStop(0, 'rgba(255,255,255,1)')
    grad.addColorStop(0.4, 'rgba(255,255,255,0.45)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = grad
    g.fillRect(0, 0, size, size)
  }
  return new THREE.CanvasTexture(canvas)
}

/**
 * Adds the plume of one source to `group` and returns what moves it.
 * `kw` is the heat it releases; `ceilingM` how high the air can climb.
 * Wisps keep their size on screen, so they read from afar and up close alike.
 */
export function addHeatPlume(group: THREE.Group, source: HeatSource, kw: number, ceilingM: number, clipping: THREE.Plane[]): Animator | null {
  if (source.xM === null || source.yM === null || !(kw > 0)) return null
  const [l, w, h] = [Math.max(source.lengthM, 0.1), Math.max(source.widthM, 0.1), Math.max(source.heightM, 0.1)]
  const top = Math.max(source.zM, 0) + h
  const room = ceilingM - top
  if (room < 0.3) return null
  // Strength from 0 (a lamp) to 1 (a large oven); square root so small sources still show.
  const strength = Math.min(1, Math.sqrt(kw / 60))
  const footprint = Math.min(l * w, 60)
  const count = Math.round(Math.min(260, 24 + 120 * strength + 3 * footprint))
  const rise = Math.min(room, 1.5 + room * (0.35 + 0.55 * strength))
  const speed = 0.35 + 1.1 * strength
  const spread = 0.25 + 0.35 * Math.max(l, w)

  const positions = new Float32Array(count * 3)
  // RGBA: each point fades on its own as it cools.
  const colors = new Float32Array(count * 4)
  const age = new Float32Array(count)
  const seed = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    age[i] = Math.random()
    seed[i * 3] = (Math.random() - 0.5) * l
    seed[i * 3 + 1] = (Math.random() - 0.5) * w
    seed[i * 3 + 2] = Math.random() * Math.PI * 2
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4))
  const material = new THREE.PointsMaterial({
    size: Math.min(26, 9 + 12 * strength + 1.5 * Math.max(l, w)),
    map: softDot(),
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    sizeAttenuation: false,
    clippingPlanes: clipping,
  })
  const points = new THREE.Points(geometry, material)
  points.frustumCulled = false
  points.renderOrder = 2
  group.add(points)

  const color = new THREE.Color()
  let clock = 0
  const place = () => {
    for (let i = 0; i < count; i++) {
      const a = age[i]
      const z = a * rise
      // The column widens as it climbs and sways a little, as warm air does.
      const widen = 1 + a * spread
      const sway = Math.sin(clock * 1.3 + seed[i * 3 + 2]) * 0.18 * a * (1 + spread)
      positions[i * 3] = source.xM! + seed[i * 3] * widen + sway
      positions[i * 3 + 1] = source.yM! + seed[i * 3 + 1] * widen + Math.cos(clock * 1.1 + seed[i * 3 + 2]) * 0.12 * a
      positions[i * 3 + 2] = top + 0.05 + z
      // Orange and dense at the source, paler and fading to nothing as it climbs and cools.
      const fade = Math.sin(Math.PI * Math.min(1, a * 1.1)) * (0.5 + 0.4 * strength)
      color.copy(HOT).lerp(WARM, a)
      colors[i * 4] = color.r
      colors[i * 4 + 1] = color.g
      colors[i * 4 + 2] = color.b
      colors[i * 4 + 3] = Math.max(0, fade)
    }
    geometry.attributes.position.needsUpdate = true
    geometry.attributes.color.needsUpdate = true
  }
  place()
  return (dt) => {
    clock += dt
    const step = (dt * speed) / rise
    for (let i = 0; i < count; i++) {
      age[i] += step * (0.75 + 0.5 * ((i * 7919) % 100) / 100)
      if (age[i] >= 1) {
        age[i] -= 1
        seed[i * 3] = (Math.random() - 0.5) * l
        seed[i * 3 + 1] = (Math.random() - 0.5) * w
      }
    }
    place()
  }
}

/** The box glows a little brighter and dimmer, like hot metal. */
export function pulseBox(box: THREE.Mesh, strength: number): Animator {
  const material = box.material as THREE.MeshStandardMaterial
  const base = material.emissiveIntensity
  let clock = Math.random() * 10
  return (dt) => {
    clock += dt
    material.emissiveIntensity = base + (0.12 + 0.25 * strength) * (0.5 + 0.5 * Math.sin(clock * 2.2))
  }
}
