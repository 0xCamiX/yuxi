// The WebGL stage: renderer, camera, orbit controls, lights and the render
// loop. It knows nothing about React; the component creates one on mount,
// refills its groups when the props change and disposes it on unmount.

import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { maxHeight } from '@/lib/geometry'
import type { BuildingModel } from '@/lib/types'
import { COLOR } from './colors'
import type { Particles } from './particles'
import { disposeTree } from './primitives'

export interface Stage {
  /** Building, turbines and annotations; refilled on every model change. */
  building: THREE.Group
  /** Particle system; refilled when a new flow field arrives. */
  flow: THREE.Group
  particles: Particles | null
  /** Turbine heads, rotated while `spinning`. */
  rotors: THREE.Object3D[]
  selectables: THREE.Object3D[]
  /** Section cut: hides what lies between wall A and the plane. */
  cutPlane: THREE.Plane
  spinning: boolean
  paused: boolean
  /** Model size the camera was last framed for. */
  framedFor: string
  setBackground: (color: THREE.ColorRepresentation) => void
  /** Frames the whole building from the default three-quarter view. */
  frame: (model: BuildingModel) => void
  /** JPEG data URL of a freshly rendered frame. */
  capture: () => string
  dispose: () => void
}

/** Largest of length, width and twice the height: the scale every annotation is sized against. */
export function sceneSize(model: BuildingModel): number {
  return Math.max(model.envelope.lengthM, model.envelope.widthM, 2 * maxHeight(model))
}

const CLICK_TOLERANCE_PX = 4
const SPIN_RAD_PER_S = 5

/**
 * Mounts a canvas inside `host`. `onPick` receives the id under a click (not a
 * drag), or null for a click on empty space. Throws when WebGL is unavailable.
 */
export function createStage(host: HTMLElement, onPick: (id: string | null) => void): Stage {
  // The drawing buffer is preserved so `capture()` can read the frame back.
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.localClippingEnabled = true
  const canvas = renderer.domElement
  canvas.style.cssText = 'display:block;width:100%;height:100%;outline:none'
  host.appendChild(canvas)

  const scene = new THREE.Scene()
  // Neutral environment: without it the aluminium of the turbines would render black.
  const pmrem = new THREE.PMREMGenerator(renderer)
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04)
  scene.environment = environment.texture
  scene.environmentIntensity = 0.5

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 3000)
  camera.up.set(0, 0, 1)
  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = true
  controls.maxPolarAngle = Math.PI / 2 - 0.03

  const sky = new THREE.HemisphereLight(COLOR.skyLight, COLOR.groundLight, 0.85)
  sky.position.set(0, 0, 1)
  const sun = new THREE.DirectionalLight(COLOR.skyLight, 1.2)
  sun.position.set(-40, -60, 90)
  const building = new THREE.Group()
  const flow = new THREE.Group()
  scene.add(sky, sun, building, flow)

  const resize = () => {
    const { clientWidth: width, clientHeight: height } = host
    if (width === 0 || height === 0) return
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  resize()

  // A click without a drag selects what is under the pointer.
  let pressedAt: [number, number] | null = null
  const onPointerDown = (event: PointerEvent) => {
    pressedAt = [event.clientX, event.clientY]
  }
  const onPointerUp = (event: PointerEvent) => {
    const start = pressedAt
    pressedAt = null
    if (!start || Math.hypot(event.clientX - start[0], event.clientY - start[1]) > CLICK_TOLERANCE_PX) return
    const rect = canvas.getBoundingClientRect()
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), camera)
    const hit = ray.intersectObjects(stage.selectables, false)[0]
    onPick((hit?.object.userData.id as string | undefined) ?? null)
  }
  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointerup', onPointerUp)

  let frameId = 0
  let previous = performance.now()
  const animate = (now: number) => {
    frameId = requestAnimationFrame(animate)
    const dt = Math.min((now - previous) / 1000, 0.1)
    previous = now
    controls.update()
    if (!stage.paused) stage.particles?.advance(dt)
    if (stage.spinning) for (const rotor of stage.rotors) rotor.rotation.z += dt * SPIN_RAD_PER_S
    renderer.render(scene, camera)
  }

  const stage: Stage = {
    building,
    flow,
    particles: null,
    rotors: [],
    selectables: [],
    cutPlane: new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
    spinning: false,
    paused: false,
    framedFor: '',
    setBackground: (color) => {
      scene.background = new THREE.Color(color)
    },
    frame: (model) => {
      const { lengthM: length, widthM: width } = model.envelope
      const height = maxHeight(model)
      const size = sceneSize(model)
      controls.target.set(length / 2, width / 2, height * 0.3)
      camera.position.set(length / 2 - size * 1.0, width / 2 - size * 1.7, height * 0.3 + size * 1.0)
      camera.near = size / 400
      camera.far = size * 40
      camera.updateProjectionMatrix()
      controls.update()
    },
    capture: () => {
      renderer.render(scene, camera)
      return canvas.toDataURL('image/jpeg', 0.9)
    },
    dispose: () => {
      cancelAnimationFrame(frameId)
      observer.disconnect()
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointerup', onPointerUp)
      controls.dispose()
      disposeTree(scene)
      environment.dispose()
      pmrem.dispose()
      renderer.dispose()
      // Browsers cap the number of live WebGL contexts: give this one back now.
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
  frameId = requestAnimationFrame(animate)
  return stage
}
