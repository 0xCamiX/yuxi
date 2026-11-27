// 3D view of the building: parametric geometry, turbines and particles that
// follow the flow field. The scene code lives in ./scene; this component only
// maps props to it and draws the overlay controls.

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { cn } from 'cn'
import { useT } from '@/i18n'
import { maxHeight } from '@/lib/geometry'
import { useShortcuts } from '@/lib/shortcuts'
import { useUnits } from '@/lib/units'
import { PERSON_HEIGHT_M, type Viewer3DHandle, type Viewer3DProps } from './contract'
import { reactsToSpace, unlessInTransientUi } from './keyboard'
import { addDimensions, addNorth, addPerson, addWind } from './scene/annotations'
import { addBuilding, type SceneContext } from './scene/building'
import { Particles } from './scene/particles'
import { disposeTree } from './scene/primitives'
import { createStage, sceneSize, type Stage } from './scene/stage'
import { addTurbines } from './scene/turbine'
import { useViewportTheme } from './useViewportTheme'
import { DEFAULT_VIEW, ViewerControls, ViewerLegend, type ViewOptions } from './ViewerOverlays'

export * from './contract'
export { temperatureRange } from './scene/particles'

/** Larger than any building: the cut plane hides nothing. */
const NO_CUT = 1e6

export const Viewer3D = forwardRef<Viewer3DHandle, Viewer3DProps>(function Viewer3D(props, ref) {
  const { model, proposal, catalog, field, scenario, selection, spinning, roof, heatPowerKw, bare = false, colorBy = 'temperature', confidenceThreshold = 0.6 } = props
  const host = useRef<HTMLDivElement>(null)
  const stage = useRef<Stage | null>(null)
  const onSelect = useRef(props.onSelect)
  onSelect.current = props.onSelect
  const onMoveHeatSource = useRef(props.onMoveHeatSource)
  onMoveHeatSource.current = props.onMoveHeatSource
  const movableHeat = !!props.onMoveHeatSource
  // Compared by value: hosts build these objects on every render.
  const roofKey = roof ? JSON.stringify(roof) : ''
  const heatKey = heatPowerKw ? JSON.stringify(heatPowerKw) : ''
  const latestModel = useRef(model)
  latestModel.current = model
  const t = useT('viewer')
  const te = useT('enums')
  const f = useUnits()
  const theme = useViewportTheme(bare)
  const [view, setView] = useState<ViewOptions>(DEFAULT_VIEW)
  const [paused, setPaused] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const hasParticles = !!field && field.sources.length > 0

  const fit = () => stage.current?.frame(latestModel.current)
  useImperativeHandle(ref, () => ({ capture: () => stage.current?.capture() ?? '', fit }), [])

  // The stage is created once and lives as long as the component.
  useEffect(() => {
    let created: Stage
    try {
      created = createStage(host.current!, (id) => onSelect.current?.(id))
    } catch {
      setUnavailable(true)
      return
    }
    stage.current = created
    return () => {
      created.dispose()
      stage.current = null
    }
  }, [])

  useEffect(() => {
    stage.current?.setBackground(theme.background)
  }, [theme.background])

  useEffect(() => {
    if (stage.current) stage.current.onDrag = movableHeat ? (id, x, y) => onMoveHeatSource.current?.(id, x, y) : null
  }, [movableHeat])

  // The building is rebuilt whenever the model, the proposal or what is shown changes.
  useEffect(() => {
    const s = stage.current
    if (!s) return
    disposeTree(s.building)
    s.selectables = []
    const ctx: SceneContext = {
      group: s.building, model, size: sceneSize(model), clipping: [s.cutPlane], selectables: s.selectables,
      selection: selection ?? null, confidenceThreshold, ink: theme.ink,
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
        if (kw !== null) return t('heatPower', { power: f.num(kw, 1) })
        return source?.surfaceTempC != null ? f.temp(source.surfaceTempC) : null
      },
      movableHeat,
    })
    s.rotors = addTurbines(ctx, proposal, catalog)
    if (view.person) addPerson(ctx, f.length(PERSON_HEIGHT_M, 2))
    if (view.dimensions) addDimensions(ctx, f.length)
    addNorth(ctx, te('compassShort.n'))
    if (scenario) addWind(ctx, scenario, t('windLabel', { speed: f.wind(scenario.windKmh) }))
    // The camera is re-framed only when the building changes size, so editing does not move the view.
    const size = `${model.envelope.lengthM}|${model.envelope.widthM}|${maxHeight(model).toFixed(1)}`
    if (s.framedFor !== size) {
      s.framedFor = size
      s.frame(model)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, proposal, catalog, scenario, selection, confidenceThreshold, view.roof, view.dimensions, view.person, theme.ink, f, t, te, roofKey, heatKey, movableHeat])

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
      s.particles = new Particles(field, [Math.min(nx * cellSizeM, model.envelope.lengthM), Math.min(ny * cellSizeM, model.envelope.widthM), nz * cellSizeM], colorBy)
      s.flow.add(s.particles.object)
    } catch {
      // A field that cannot be decoded is simply not animated.
      s.particles = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field])

  useEffect(() => {
    const s = stage.current
    if (!s) return
    s.spinning = !!spinning
    s.paused = paused
    if (s.particles) s.particles.colorBy = colorBy
  }, [spinning, paused, colorBy, field])

  const patchView = (patch: Partial<ViewOptions>) => setView((current) => ({ ...current, ...patch }))
  const toggle = (key: 'roof' | 'dimensions' | 'person') => setView((current) => ({ ...current, [key]: !current[key] }))
  const togglePause = () => setPaused((current) => !current)

  useShortcuts(
    bare
      ? []
      : [
          { id: 'viewer.fit', keys: 'f', group: 'viewer', label: t('fit'), run: unlessInTransientUi(fit) },
          { id: 'viewer.roof', keys: 'r', group: 'viewer', label: t('roof'), run: unlessInTransientUi(() => toggle('roof')) },
          { id: 'viewer.dimensions', keys: 'm', group: 'viewer', label: t('dimensions'), run: unlessInTransientUi(() => toggle('dimensions')) },
          { id: 'viewer.person', keys: 'h', group: 'viewer', label: t('personShortcut'), run: unlessInTransientUi(() => toggle('person')) },
          // Space also presses the focused button, so the key is handled below and only listed here.
          ...(hasParticles ? [{ id: 'viewer.pause', keys: 'space', group: 'viewer' as const, label: t('pauseResume'), passive: true, run: togglePause }] : []),
        ],
    [bare, hasParticles, t],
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
    <div className={cn('relative size-full overflow-hidden bg-viewport', props.className)} data-testid="viewer3d">
      <div ref={host} className="absolute inset-0" role="img" aria-label={t('ariaLabel')} />
      {unavailable && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted-foreground">{t('unavailable')}</div>}
      {!bare && !unavailable && (
        <>
          <ViewerControls view={view} onChange={patchView} onFit={fit} particles={hasParticles} paused={paused} onTogglePause={togglePause} />
          {field && <ViewerLegend field={field} colorBy={colorBy} />}
        </>
      )}
    </div>
  )
})
