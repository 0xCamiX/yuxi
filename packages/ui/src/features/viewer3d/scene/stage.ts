// The WebGL stage: renderer, camera, orbit controls, lights and the render
// loop. It knows nothing about React; the component creates one on mount,
// refills its groups when the props change and disposes it on unmount.

import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { maxHeight } from '@yuxi/ui/lib/geometry'
import type { BuildingModel } from '@yuxi/ui/lib/types'
import { COLOR } from './colors'
import type { Particles } from './particles'
import { disposeTree } from './primitives'
import type { RotorSpin } from './turbine'

export interface Stage {
  /** Building, turbines and annotations; refilled on every model change. */
  building: THREE.Group
  /** Particle system; refilled when a new flow field arrives. */
  flow: THREE.Group
  particles: Particles | null
  /** Turbine heads; each follows the speed of its `userData.spin.key`. */
  rotors: THREE.Object3D[]
  /** Called on every frame while not paused: the warm air over the heat sources. Refilled with the building. */
  animators: ((dt: number) => void)[]
  /**
   * Speed each kind of turbine should turn at, in rad/s by spin key. The heads
   * do not jump to it: they pick up speed and coast down like a real rotor.
   */
  spinTargets: Map<string, number>
  selectables: THREE.Object3D[]
  /**
   * Called while a movable element (`userData.movable`) is dragged over a
   * horizontal plane, with the new plan position of its centre. Null: nothing moves.
   */
  onDrag: ((id: string, x: number, y: number) => void) | null
  /** Section cut: hides what lies between wall A and the plane. */
  cutPlane: THREE.Plane
  paused: boolean
  /** Model size the camera was last framed for. */
  framedFor: string
  setBackground: (color: THREE.ColorRepresentation) => void
  /** Frames the whole building from the default three-quarter view, as large as the canvas allows. */
  frame: (model: BuildingModel) => void
  /** Brings the camera closer (below 1) or farther (above 1) from what it looks at. */
  zoom: (factor: number) => void
  /** Whether the wheel and a vertical swipe are left to the page; see `StageOptions.scrollsWithPage`. */
  setScrollsWithPage: (on: boolean) => void
  /** JPEG data URL of a freshly rendered frame. */
  capture: () => string
  dispose: () => void
}

/** Largest of length, width and twice the height: the scale every annotation is sized against. */
export function sceneSize(model: BuildingModel): number {
  return Math.max(model.envelope.lengthM, model.envelope.widthM, 2 * maxHeight(model))
}

/** What a movable mesh carries in `userData.movable`: where its centre is and how far it may go. */
interface Movable {
  x: number
  y: number
  bounds: [minX: number, maxX: number, minY: number, maxY: number]
}

/** The default view: from the front-left corner, above the roof. */
const VIEW_FROM = new THREE.Vector3(-1, -1.7, 1).normalize()
/** Share of the canvas the building takes in the default view: the rest is for the controls over it. */
const FILL_X = 0.92
const FILL_Y = 0.76
/** How far up its middle goes, in half canvases: the panels at the bottom are taller than the bar at the top. */
const RAISED = 0.06

/**
 * Where the camera goes so that `points` fill the view from `VIEW_FROM`: the
 * closest place from which every one is inside, with as much room on one side as
 * on the other. Returns the point to look at and how far from it to be.
 */
function fitView(points: THREE.Vector3[], around: THREE.Vector3, fovDeg: number, aspect: number): { target: THREE.Vector3; distance: number } {
  const right = new THREE.Vector3(0, 0, 1).cross(VIEW_FROM).normalize()
  const up = VIEW_FROM.clone().cross(right)
  const half = Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2)
  // A point is inside when |x - shift| <= (distance - z) * slope, with z towards the camera.
  const fit = (axis: THREE.Vector3, slope: number) => {
    let [most, least] = [-Infinity, -Infinity]
    for (const p of points) {
      const from = p.clone().sub(around)
      const [across, near] = [from.dot(axis), from.dot(VIEW_FROM) * slope]
      most = Math.max(most, across + near)
      least = Math.max(least, near - across)
    }
    return { shift: (most - least) / 2, distance: (most + least) / 2 / slope }
  }
  const [x, y] = [fit(right, half * aspect * FILL_X), fit(up, half * FILL_Y)]
  const distance = Math.max(x.distance, y.distance)
  return { target: around.clone().addScaledVector(right, x.shift).addScaledVector(up, y.shift - distance * half * RAISED), distance }
}

const CLICK_TOLERANCE_PX = 4
/** Dragged elements snap to this grid (m). */
const DRAG_STEP_M = 0.05
/** Seconds a head takes to close most of the gap to a higher speed, and to a lower one: it coasts longer than it takes to start. */
const SPIN_UP_S = 0.9
const SPIN_DOWN_S = 2.4
/** Below this speed (rad/s) a head with nothing driving it is at rest. */
const SPIN_REST = 0.01

export interface StageOptions {
  /** The canvas sits in a page that scrolls: the wheel and a vertical swipe are left to the page. */
  scrollsWithPage?: boolean
  /** Called when a wheel turn was left to the page, so the view can say how to zoom instead. */
  onWheelLeftToPage?: () => void
}

/**
 * Mounts a canvas inside `host`. `onPick` receives the id under a click (not a
 * drag), or null for a click on empty space. Throws when WebGL is unavailable.
 */
export function createStage(host: HTMLElement, onPick: (id: string | null) => void, options: StageOptions = {}): Stage {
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
  // In a page that scrolls, the wheel belongs to the page unless Ctrl or Cmd is
  // held, which is also what a pinch on a trackpad sends. The listener goes in
  // before the controls add theirs, so they never see the turns left to the page.
  let pageScroll = !!options.scrollsWithPage
  const onWheel = (event: WheelEvent) => {
    if (!pageScroll || event.ctrlKey || event.metaKey) return
    event.stopImmediatePropagation()
    options.onWheelLeftToPage?.()
  }
  canvas.addEventListener('wheel', onWheel, { capture: true, passive: true })
  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = true
  controls.maxPolarAngle = Math.PI / 2 - 0.03
  // The controls claim every touch. Here a vertical swipe scrolls the page;
  // a sideways drag and a pinch still reach them.
  canvas.style.touchAction = pageScroll ? 'pan-y' : 'none'

  const sky = new THREE.HemisphereLight(COLOR.skyLight, COLOR.groundLight, 0.85)
  sky.position.set(0, 0, 1)
  const sun = new THREE.DirectionalLight(COLOR.skyLight, 1.2)
  sun.position.set(-40, -60, 90)
  const building = new THREE.Group()
  const flow = new THREE.Group()
  scene.add(sky, sun, building, flow)

  /** The building in the default view; null once the person moves the camera, which then stays where it is. */
  let framed: BuildingModel | null = null
  controls.addEventListener('start', () => (framed = null))
  const place = (model: BuildingModel) => {
    const { lengthM: length, widthM: width } = model.envelope
    const height = maxHeight(model)
    const size = sceneSize(model)
    // The walls and the roof, and the dimensions in front and to the left of them.
    const corners = [-0.12 * size, length].flatMap((x) => [-0.13 * size, width].map((y) => new THREE.Vector3(x, y, 0)))
    const top = [0, length].flatMap((x) => [0, width].map((y) => new THREE.Vector3(x, y, height)))
    const { target, distance } = fitView([...corners, ...top], new THREE.Vector3(length / 2, width / 2, height * 0.3), camera.fov, camera.aspect)
    controls.target.copy(target)
    camera.position.copy(target).addScaledVector(VIEW_FROM, distance)
    camera.near = size / 400
    camera.far = size * 40
    camera.updateProjectionMatrix()
    controls.update()
    framed = model
  }

  const resize = () => {
    const { clientWidth: width, clientHeight: height } = host
    if (width === 0 || height === 0) return
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    if (framed) place(framed)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  resize()

  const rayFrom = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect()
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), camera)
    return ray
  }

  // A movable element follows the pointer over the horizontal plane it was
  // grabbed on. The scene is rebuilt while it moves, so only numbers are kept.
  let drag: { id: string; pointer: number; plane: THREE.Plane; offset: [number, number]; bounds: Movable['bounds']; last: [number, number]; moved: boolean } | null = null
  let pressedAt: [number, number] | null = null
  const snap = (value: number, min: number, max: number) => Math.min(Math.max(Math.round(value / DRAG_STEP_M) * DRAG_STEP_M, min), max)
  const endDrag = () => {
    if (!drag) return false
    const { moved, pointer } = drag
    drag = null
    controls.enabled = true
    if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer)
    canvas.style.cursor = ''
    return moved
  }
  const onPointerDown = (event: PointerEvent) => {
    pressedAt = [event.clientX, event.clientY]
    if (!stage.onDrag || event.button !== 0) return
    const hit = rayFrom(event).intersectObjects(stage.selectables, false)[0]
    const movable = hit?.object.userData.movable as Movable | undefined
    if (!hit || !movable) return
    drag = {
      id: hit.object.userData.id as string,
      pointer: event.pointerId,
      plane: new THREE.Plane(new THREE.Vector3(0, 0, 1), -hit.point.z),
      offset: [movable.x - hit.point.x, movable.y - hit.point.y],
      bounds: movable.bounds,
      last: [movable.x, movable.y],
      moved: false,
    }
    // The camera stays still while the element moves.
    event.stopImmediatePropagation()
    controls.enabled = false
    canvas.setPointerCapture(event.pointerId)
    canvas.style.cursor = 'grabbing'
    onPick(drag.id)
  }
  const onPointerMove = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointer) return
    const point = rayFrom(event).ray.intersectPlane(drag.plane, new THREE.Vector3())
    if (!point) return
    const [minX, maxX, minY, maxY] = drag.bounds
    const next: [number, number] = [snap(point.x + drag.offset[0], minX, maxX), snap(point.y + drag.offset[1], minY, maxY)]
    if (next[0] === drag.last[0] && next[1] === drag.last[1]) return
    drag.last = next
    drag.moved = true
    stage.onDrag?.(drag.id, Number(next[0].toFixed(2)), Number(next[1].toFixed(2)))
  }
  // A click without a drag selects what is under the pointer.
  const onPointerUp = (event: PointerEvent) => {
    const start = pressedAt
    pressedAt = null
    // The element was already selected when it was grabbed.
    if (drag) return void endDrag()
    if (!start || Math.hypot(event.clientX - start[0], event.clientY - start[1]) > CLICK_TOLERANCE_PX) return
    const hit = rayFrom(event).intersectObjects(stage.selectables, false)[0]
    onPick((hit?.object.userData.id as string | undefined) ?? null)
  }
  // Capture phase: a drag must be claimed before the orbit controls start turning the camera.
  canvas.addEventListener('pointerdown', onPointerDown, true)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', endDrag)

  // Speed and angle of each kind of turbine. They outlive the rebuilds of the
  // scene, so a change of scenario slows the heads down instead of restarting them.
  const spins = new Map<string, { speed: number; angle: number }>()
  const turnRotors = (dt: number) => {
    for (const key of stage.spinTargets.keys()) if (!spins.has(key)) spins.set(key, { speed: 0, angle: 0 })
    for (const [key, spin] of spins) {
      const target = stage.spinTargets.get(key) ?? 0
      spin.speed += (target - spin.speed) * (1 - Math.exp(-dt / (target > spin.speed ? SPIN_UP_S : SPIN_DOWN_S)))
      if (target === 0 && spin.speed < SPIN_REST) spin.speed = 0
      spin.angle = (spin.angle + spin.speed * dt) % (2 * Math.PI)
    }
    for (const rotor of stage.rotors) {
      const spin = spins.get((rotor.userData.spin as RotorSpin | undefined)?.key ?? '')
      if (spin) rotor.rotation.z = spin.angle
    }
  }

  let frameId = 0
  let previous = performance.now()
  const animate = (now: number) => {
    frameId = requestAnimationFrame(animate)
    const dt = Math.min((now - previous) / 1000, 0.1)
    previous = now
    controls.update()
    if (!stage.paused) {
      stage.particles?.advance(dt)
      turnRotors(dt)
      for (const step of stage.animators) step(dt)
    }
    renderer.render(scene, camera)
  }

  const stage: Stage = {
    building,
    flow,
    particles: null,
    rotors: [],
    animators: [],
    spinTargets: new Map(),
    selectables: [],
    onDrag: null,
    cutPlane: new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
    paused: false,
    framedFor: '',
    setBackground: (color) => {
      scene.background = new THREE.Color(color)
    },
    frame: place,
    zoom: (factor) => {
      framed = null
      const offset = camera.position.clone().sub(controls.target)
      const distance = THREE.MathUtils.clamp(offset.length() * factor, camera.near * 4, camera.far / 4)
      camera.position.copy(controls.target).add(offset.setLength(distance))
      controls.update()
    },
    setScrollsWithPage: (on) => {
      pageScroll = on
      canvas.style.touchAction = on ? 'pan-y' : 'none'
    },
    capture: () => {
      renderer.render(scene, camera)
      return canvas.toDataURL('image/jpeg', 0.9)
    },
    dispose: () => {
      cancelAnimationFrame(frameId)
      observer.disconnect()
      canvas.removeEventListener('pointerdown', onPointerDown, true)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', endDrag)
      canvas.removeEventListener('wheel', onWheel, true)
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
