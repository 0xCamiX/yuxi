// 3D view of the building: parametric geometry, turbines and particles that
// follow the flow field. The scene code lives in ./scene; this component only
// maps props to it and draws the overlay controls.

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { cn } from 'cn'
import { useViewportExpansion, useViewportKeys } from '@yuxi/ui/components/viewport'
import { useT } from '@yuxi/ui/i18n'
import { maxHeight, roofHeight } from '@yuxi/ui/lib/geometry'
import { isMac } from '@yuxi/ui/lib/keys'
import { useUnits } from '@yuxi/ui/lib/units'
import { PERSON_HEIGHT_M, type Viewer3DHandle, type Viewer3DProps } from './contract'
import { reactsToSpace, unlessInTransientUi } from './keyboard'
import { addDimensions, addNorth, addPerson, addWind } from './scene/annotations'
import { addBuilding, type SceneContext } from './scene/building'
import { Particles, type HeatEmitter } from './scene/particles'
import { disposeTree } from './scene/primitives'
import { createStage, sceneSize, type Stage } from './scene/stage'
import { addTurbines, type RotorSpin } from './scene/turbine'
import { spinRadPerS, toRpm } from './spin'
import { useViewportTheme } from './useViewportTheme'
import { DEFAULT_VIEW, HEAT_LABELS, ViewerControls, ViewerLegend, type ViewOptions } from './ViewerOverlays'
import type { HeatLabels } from './scene/building'
import { estimatedKw, useHeatUnit } from '@yuxi/ui/lib/heat'

const HEAT_LABELS_KEY = 'yuxi.viewer.heatLabels'
const HEAT_AIR_KEY = 'yuxi.viewer.heatAir'

function savedHeatAir(): boolean {
  try {
    return localStorage.getItem(HEAT_AIR_KEY) !== 'off'
  } catch {
    return true
  }
}

/** The size of the heat labels chosen last, kept on this computer. */
function savedHeatLabels(): HeatLabels {
  try {
    const saved = localStorage.getItem(HEAT_LABELS_KEY)
    return HEAT_LABELS.find((x) => x === saved) ?? DEFAULT_VIEW.heatLabels
  } catch {
    return DEFAULT_VIEW.heatLabels
  }
}

export * from './contract'
export { temperatureRange } from './scene/particles'

/** Larger than any building: the cut plane hides nothing. */
const NO_CUT = 1e6

/** How long the note on how to zoom stays after a wheel turn left to the page (ms). */
const ZOOM_HINT_MS = 2200

export const Viewer3D = forwardRef<Viewer3DHandle, Viewer3DProps>(function Viewer3D(props, ref) {
  const { model, proposal, catalog, field, scenario, selection, spin, roof, heatPowerKw, bare = false, scrollsWithPage = false, colorBy = 'temperature', confidenceThreshold = 0.6, labelScale = 1, zoomButtons = false } = props
  const host = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const stage = useRef<Stage | null>(null)
  const onSelect = useRef(props.onSelect)
  onSelect.current = props.onSelect
  const onMoveElement = useRef(props.onMoveElement)
  onMoveElement.current = props.onMoveElement
  const movable = !!props.onMoveElement
  // Compared by value: hosts build these objects on every render.
  const roofKey = roof ? JSON.stringify(roof) : ''
  const heatKey = heatPowerKw ? JSON.stringify(heatPowerKw) : ''
  const spinKey = spin ? JSON.stringify(spin) : ''
  const latestModel = useRef(model)
  latestModel.current = model
  const t = useT('viewer')
  const te = useT('enums')
  const f = useUnits()
  const theme = useViewportTheme(bare)
  // The pictures of the report keep the roof off: they are there to show the air inside.
  const [view, setView] = useState<ViewOptions>(() => ({ ...DEFAULT_VIEW, roof: DEFAULT_VIEW.roof && !bare, heatLabels: savedHeatLabels(), heatAir: savedHeatAir() }))
  const heatUnit = useHeatUnit((x) => x.unit)
  const [paused, setPaused] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  // Offered where the host can show the view on the whole screen.
  const expansion = useViewportExpansion()
  const toggleExpanded = useRef(expansion?.toggle)
  toggleExpanded.current = expansion?.toggle
  const expandable = !!expansion
  const hasParticles = !!field && field.sources.length > 0

  const fit = () => stage.current?.frame(latestModel.current)
  useImperativeHandle(ref, () => ({ capture: () => stage.current?.capture() ?? '', fit }), [])

  // In a page that scrolls the wheel is the page's: whoever turns it on the view is told how to zoom.
  const [zoomHint, setZoomHint] = useState(false)
  const zoomHintTimer = useRef(0)
  const showZoomHint = () => {
    setZoomHint(true)
    window.clearTimeout(zoomHintTimer.current)
    zoomHintTimer.current = window.setTimeout(() => setZoomHint(false), ZOOM_HINT_MS)
  }

  // The stage is created once and lives as long as the component.
  useEffect(() => {
    let created: Stage
    try {
      created = createStage(host.current!, (id) => onSelect.current?.(id), { scrollsWithPage, onWheelLeftToPage: showZoomHint })
    } catch {
      setUnavailable(true)
      return
    }
    stage.current = created
    return () => {
      window.clearTimeout(zoomHintTimer.current)
      created.dispose()
      stage.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    stage.current?.setBackground(theme.background)
  }, [theme.background])

  useEffect(() => {
    stage.current?.setScrollsWithPage(scrollsWithPage)
  }, [scrollsWithPage])

  useEffect(() => {
    if (stage.current) stage.current.onDrag = movable ? (id, x, y) => onMoveElement.current?.(id, x, y) : null
  }, [movable])

  // The building is rebuilt whenever the model, the proposal or what is shown changes.
  useEffect(() => {
    const s = stage.current
    if (!s) return
    disposeTree(s.building)
    s.selectables = []
    s.animators = []
    const ctx: SceneContext = {
      group: s.building, model, size: sceneSize(model), clipping: [s.cutPlane], selectables: s.selectables,
      selection: selection ?? null, confidenceThreshold, ink: theme.ink, animators: s.animators,
    }
    const temp = (value: number | null) => (value === null ? null : f.temp(value))
    const [above, below] = [temp(roof?.aboveC ?? null), temp(roof?.belowC ?? null)]
    addBuilding(ctx, {
      proposal,
      scenario,
      roofVisible: view.roof,
      wallLabel: (wall, partyWall) => (partyWall ? t('partyWallLabel', { wall }) : wall),
      roof: roof && {
        ...roof,
        aboveLabel: above && t(roof.measured ? 'roofAboveMeasured' : 'roofAbove', { temp: above }),
        belowLabel: below && (roof.measured ? t('roofBelowMeasured', { temp: below }) : roof.heatFluxWm2 !== null ? t('roofBelowFlux', { temp: below, flux: f.num(roof.heatFluxWm2, 0) }) : t('roofBelow', { temp: below })),
      },
      // What each source releases: the simulated power when there is one, else what the advisor entered.
      heatLabel: (id) => {
        const source = model.heatSources.find((h) => h.id === id)
        const kw = heatPowerKw?.[id] ?? source?.powerKw ?? null
        const temp = source?.surfaceTempC != null ? f.temp(source.surfaceTempC) : null
        const power = kw === null ? null : heatUnit === 'W' ? t('heatPowerW', { power: f.num(kw * 1000, 0) }) : t('heatPower', { power: f.num(kw, 1) })
        return [power, temp].filter(Boolean).join(' · ') || null
      },
      heatKw: view.heatAir
        ? (id) => {
            const source = model.heatSources.find((h) => h.id === id)
            return heatPowerKw?.[id] ?? (source ? estimatedKw(source) : null)
          }
        : null,
      movable,
      heatLabels: view.heatLabels,
      // With the air animated, the warm air rises as particles the flow carries away.
      heatPlume: !hasParticles,
    })
    s.rotors = addTurbines(ctx, proposal, catalog)
    if (view.person) addPerson(ctx, f.length(PERSON_HEIGHT_M, 2))
    if (view.dimensions) addDimensions(ctx, f.length)
    addNorth(ctx, te('compassShort.n'))
    if (scenario) addWind(ctx, scenario, t('windLabel', { speed: f.wind(scenario.windKmh) }))
    if (labelScale !== 1) {
      s.building.traverse((o) => {
        if (o.userData.label) o.scale.multiplyScalar(labelScale)
      })
    }
    // The camera is re-framed only when the building changes size, so editing does not move the view.
    const size = `${model.envelope.lengthM}|${model.envelope.widthM}|${maxHeight(model).toFixed(1)}`
    if (s.framedFor !== size) {
      s.framedFor = size
      s.frame(model)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, proposal, catalog, scenario, selection, confidenceThreshold, view.roof, view.dimensions, view.person, view.heatLabels, view.heatAir, heatUnit, theme.ink, f, t, te, roofKey, heatKey, movable, labelScale, hasParticles])

  // After the building effect, which makes the heads: each kind of turbine is told how fast the wind turns it.
  useEffect(() => {
    const s = stage.current
    if (!s) return
    s.spinTargets = new Map(s.rotors.map((rotor) => {
      const { key, headDiameterM } = rotor.userData.spin as RotorSpin
      return [key, spinRadPerS(spin, key, headDiameterM)]
    }))
    // The fastest head, in turns per minute: read by the end-to-end test.
    if (root.current) root.current.dataset.turbineRpm = toRpm(Math.max(0, ...s.spinTargets.values())).toFixed(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spinKey, model, proposal, catalog])

  useEffect(() => {
    if (stage.current) stage.current.cutPlane.constant = view.cut > 0 ? -view.cut * model.envelope.widthM : NO_CUT
  }, [view.cut, model.envelope.widthM])

  // Particles are rebuilt when a new field arrives. The model and the colour
  // are left out on purpose: the field was computed for that model, and the
  // colour changes without restarting the particles.
  useEffect(() => {
    const s = stage.current
    if (!s) return
    disposeTree(s.flow)
    s.particles = null
    if (!field || field.sources.length === 0) return
    const { nx, ny, nz, cellSizeM } = field
    try {
      // Each heat source that gives off heat releases hot air from its top.
      const heat: HeatEmitter[] = view.heatAir
        ? model.heatSources.flatMap((h) => {
            const kw = heatPowerKw?.[h.id] ?? estimatedKw(h) ?? 0
            return h.xM === null || h.yM === null || !(kw > 0) ? [] : [{ x: h.xM, y: h.yM, topM: Math.max(h.zM, 0) + Math.max(h.heightM, 0.1), lengthM: Math.max(h.lengthM, 0.1), widthM: Math.max(h.widthM, 0.1), kw }]
          })
        : []
      s.particles = new Particles(field, [Math.min(nx * cellSizeM, model.envelope.lengthM), Math.min(ny * cellSizeM, model.envelope.widthM), nz * cellSizeM], colorBy, heat, roof?.heatFluxWm2 ? roof.heatFluxWm2 / 150 : 0, (x, y) => roofHeight(model, x, y))
      s.flow.add(s.particles.object)
    } catch {
      // A field that cannot be decoded is simply not animated.
      s.particles = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field, view.heatAir, heatKey, roofKey])

  useEffect(() => {
    const s = stage.current
    if (!s) return
    s.paused = paused
    if (s.particles) s.particles.colorBy = colorBy
  }, [paused, colorBy, field])

  const patchView = (patch: Partial<ViewOptions>) => setView((current) => ({ ...current, ...patch }))
  useEffect(() => {
    try {
      localStorage.setItem(HEAT_LABELS_KEY, view.heatLabels)
    } catch {
      // Without storage the choice lasts while the view is open.
    }
  }, [view.heatLabels])
  useEffect(() => {
    try {
      localStorage.setItem(HEAT_AIR_KEY, view.heatAir ? 'on' : 'off')
    } catch {
      // Without storage the choice lasts while the view is open.
    }
  }, [view.heatAir])
  const hasHeat = model.heatSources.some((h) => h.xM !== null && h.yM !== null)
  const cycleHeatLabels = () => setView((current) => ({ ...current, heatLabels: HEAT_LABELS[(HEAT_LABELS.indexOf(current.heatLabels) + 1) % HEAT_LABELS.length] }))
  const toggle = (key: 'roof' | 'dimensions' | 'person') => setView((current) => ({ ...current, [key]: !current[key] }))
  const togglePause = () => setPaused((current) => !current)

  useViewportKeys(
    bare
      ? []
      : [
          { id: 'viewer.fit', keys: 'f', label: t('fit'), run: unlessInTransientUi(fit) },
          { id: 'viewer.roof', keys: 'r', label: t('roof'), run: unlessInTransientUi(() => toggle('roof')) },
          { id: 'viewer.dimensions', keys: 'm', label: t('dimensions'), run: unlessInTransientUi(() => toggle('dimensions')) },
          { id: 'viewer.person', keys: 'h', label: t('personShortcut'), run: unlessInTransientUi(() => toggle('person')) },
          ...(hasHeat ? [{ id: 'viewer.heatLabels', keys: 'l', label: t('heatLabelsShortcut'), run: unlessInTransientUi(cycleHeatLabels) }] : []),
          // Space also presses the focused button, so the key is handled below and only listed here.
          ...(hasParticles ? [{ id: 'viewer.pause', keys: 'space', label: t('pauseResume'), passive: true, run: togglePause }] : []),
          ...(expandable ? [{ id: 'viewer.fullscreen', keys: 'shift+f', label: t('fullscreen'), run: unlessInTransientUi(() => toggleExpanded.current?.()) }] : []),
        ],
    [bare, hasParticles, expandable, hasHeat, t],
  )

  useEffect(() => {
    if (bare || !hasParticles) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== ' ' || event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey || reactsToSpace(event.target)) return
      event.preventDefault()
      togglePause()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [bare, hasParticles])

  return (
    <div ref={root} className={cn('relative size-full overflow-hidden bg-viewport', props.className)} data-testid="viewer3d">
      <div ref={host} className="absolute inset-0" role="img" aria-label={t('ariaLabel')} />
      {unavailable && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted-foreground">{t('unavailable')}</div>}
      {!bare && !unavailable && (
        <>
          <ViewerControls view={view} onChange={patchView} onFit={fit} particles={hasParticles} paused={paused} onTogglePause={togglePause} expansion={expansion} heat={hasHeat} onZoom={zoomButtons ? (factor) => stage.current?.zoom(factor) : undefined} />
          {field && <ViewerLegend field={field} colorBy={colorBy} />}
        </>
      )}
      {zoomHint && !bare && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 flex -translate-y-1/2 justify-center px-4" role="status">
          <span className="rounded-md bg-foreground/85 px-3 py-1.5 text-center text-xs font-medium text-background shadow-sm" data-testid="viewer-zoom-hint">
            {t('zoomHint', { key: isMac ? '⌘' : 'Ctrl' })}
          </span>
        </div>
      )}
    </div>
  )
})
