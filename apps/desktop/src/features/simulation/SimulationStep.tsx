// Simulation step: the 3D view animates the air path of one scenario, today or
// with the proposal, beside an inspector that edits the scenario and shows the
// results. Scenario edits auto-save and the simulation follows.

import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeftIcon, ChevronRightIcon, PlayIcon, TriangleAlertIcon, WindIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { EmptyState, IconButton, SelectField, Spinner, Tip } from '@yuxi/ui/components/fields'
import { Glass, useViewportExpansion, ViewportOverlay } from '@yuxi/ui/components/viewport'
import { useScenarioName } from '@yuxi/ui/features/simulation/labels'
import { Viewer3D, type ColorBy } from '@yuxi/ui/features/viewer3d/Viewer3D'
import { useT } from '@yuxi/ui/i18n'
import type { FlowField, Scenario, SimResult } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { InspectorBody, StepSplit } from '@/features/workspace/layout'
import { useWorkspaceNav } from '@/features/workspace/navigation'
import { call } from '@/lib/api'
import { notify } from '@/lib/notify'
import { activeProposal } from '@/lib/proposals'
import { usePhaseStages, useStageField } from '@/features/proposal/stages'
import { useDraft } from '@/lib/save-queue'
import { useShortcuts } from '@/lib/shortcuts'
import { useCatalog } from '@/stores/catalog'
import { useBundle, useProject } from '@/stores/project'
import { BlockerNotice, useBlocker } from './blocker'
import { ResultsPanel } from './ResultsPanel'
import { ScenarioPanel } from './ScenarioPanel'
import { Segmented } from './Segmented'
import { canSimulate, resultFor, useSimulation, type Variant } from './useSimulation'

/**
 * On the whole screen the inspector is out of sight: the scenario, with the
 * buttons to walk through the wind levels, and its key figures stay over the view.
 */
function ScenarioBar({ scenario, canStep, onStep, result, targetAch }: { scenario: Scenario | null; canStep: boolean; onStep: (delta: number) => void; result: SimResult | null; targetAch: number }) {
  const t = useT('simulation')
  const f = useUnits()
  const scenarioName = useScenarioName()
  const expansion = useViewportExpansion()
  if (!expansion?.expanded || !scenario) return null
  const figures: { label: string; value: string; warning?: boolean }[] = result
    ? [
        { label: t('statAch'), value: f.num(result.ach, 1), warning: result.ach < targetAch },
        { label: t('statFreshAir'), value: f.flow(result.freshAirM3h) },
        { label: t('statIndoorTemp'), value: f.temp(result.indoorTempC) },
      ]
    : []
  return (
    <ViewportOverlay corner="bottom-center">
      <Glass className="gap-3 px-2 py-1.5">
        <div className="flex items-center gap-1" role="group" aria-label={t('hudLabel')} data-testid="simulation-hud">
          <IconButton icon={ChevronLeftIcon} label={t('previousScenario')} keys="," side="top" disabled={!canStep} onClick={() => onStep(-1)} />
          <div className="flex min-w-36 flex-col items-center px-1 leading-tight">
            <span className="text-sm font-medium" data-testid="simulation-hud-scenario" data-wind-kmh={scenario.windKmh}>{scenarioName(scenario)}</span>
            <span className="text-muted-foreground tabular-nums">{t('hudWind', { wind: f.wind(scenario.windKmh) })}</span>
          </div>
          <IconButton icon={ChevronRightIcon} label={t('nextScenario')} keys="." side="top" disabled={!canStep} onClick={() => onStep(1)} data-testid="simulation-hud-next" />
        </div>
        {figures.map((figure) => (
          <div key={figure.label} className="flex flex-col border-l pl-3 leading-tight">
            <span className="text-muted-foreground">{figure.label}</span>
            <span className={figure.warning ? 'text-sm font-semibold text-warning tabular-nums' : 'text-sm font-semibold tabular-nums'}>{figure.value}</span>
          </div>
        ))}
      </Glass>
    </ViewportOverlay>
  )
}

/** Flows under this (m³/h) are numerical noise, not air. */
const MIN_REVERSED_M3H = 1

/** How much air comes in through the wind turbines and how many of them let it in; null when they all take it out. */
function reversedTurbines(result: SimResult | null | undefined): { flowM3h: number; inwards: number; total: number } | null {
  if (!result || !((result.reversedM3h ?? 0) > MIN_REVERSED_M3H)) return null
  let [inwards, total] = [0, 0]
  for (const path of result.paths) {
    if (path.kind !== 'turbine' && path.existingKind !== 'wind_turbine') continue
    const quantity = path.quantity ?? 0
    total += quantity
    inwards += path.unitFlowsM3h ? path.unitFlowsM3h.filter((flow) => flow > MIN_REVERSED_M3H).length : path.inflowM3h > path.outflowM3h ? quantity : 0
  }
  return { flowM3h: result.reversedM3h ?? 0, inwards, total }
}

const STAGE_TEXT = {
  first: ['stageFirst', 'stageFirstHint'],
  second: ['stageSecond', 'stageSecondHint'],
  complete: ['stageComplete', 'stageCompleteHint'],
} as const

export default function SimulationStep() {
  const t = useT('simulation')
  const f = useUnits()
  const bundle = useBundle()
  const project = bundle.project
  const model = bundle.model?.model ?? null
  const saveProject = useProject((s) => s.saveProject)
  const goTo = useWorkspaceNav((s) => s.goTo)
  const catalog = useCatalog((s) => s.catalog)
  const loadCatalog = useCatalog((s) => s.load)
  const scenarioName = useScenarioName()
  const blocked = useBlocker()
  useEffect(() => {
    loadCatalog()
  }, [loadCatalog])

  const draft = useDraft(project, saveProject, notify.error)
  const scenarios = draft.value.scenarios
  const sim = useSimulation(canSimulate(bundle))
  const hasProposal = !!sim.simulation?.proposed

  const design = scenarios.find((s) => s.isDesign) ?? scenarios[0]
  const [scenarioId, setScenarioId] = useState(design?.id ?? '')
  const scenario = scenarios.find((s) => s.id === scenarioId) ?? design ?? null
  const [variant, setVariant] = useState<Variant>('current')
  const [colorBy, setColorBy] = useState<ColorBy>('temperature')
  const [tab, setTab] = useState('scenario')
  const [field, setField] = useState<FlowField | null>(null)
  const [fieldLoading, setFieldLoading] = useState(false)

  // Once there is a proposal, the comparison is what the advisor came to see.
  useEffect(() => {
    if (hasProposal) setVariant('proposed')
  }, [hasProposal])
  const shownVariant: Variant = variant === 'proposed' && hasProposal ? 'proposed' : 'current'

  const simulation = sim.simulation
  const projectId = project.id
  const shownScenarioId = scenario?.id
  // A proposal in two phases: the air of phase 1, of phase 2 alone, or of both together.
  const phases = usePhaseStages(project.proposals, activeProposal(project))
  const staged = shownVariant === 'proposed' && !!phases
  const stageFlow = useStageField(projectId, shownScenarioId, phases?.shown ?? null, staged && !!simulation, simulation)
  useEffect(() => {
    if (!simulation || !shownScenarioId || staged) return
    let current = true
    setFieldLoading(true)
    call('flow_field', { projectId, scenarioId: shownScenarioId, variant: shownVariant })
      .then((r) => current && setField(r.field))
      .catch(() => current && setField(null))
      .finally(() => current && setFieldLoading(false))
    return () => {
      current = false
    }
  }, [simulation, shownScenarioId, shownVariant, projectId, staged])

  const changeScenario = (mutate: (s: Scenario) => void) => {
    if (!scenario) return
    const id = scenario.id
    draft.change((p) => {
      const target = p.scenarios.find((s) => s.id === id)
      if (target) mutate(target)
    })
  }
  const stepScenario = (delta: number) => {
    if (scenarios.length < 2 || !scenario) return
    const index = scenarios.findIndex((s) => s.id === scenario.id)
    setScenarioId(scenarios[(index + delta + scenarios.length) % scenarios.length].id)
  }
  const runNow = () => {
    if (blocked) return void notify.info(blocked.text)
    setTab('results')
    // Pending edits go first: the engine reads what is saved.
    draft.flush().then(sim.run)
  }
  const toggleVariant = () => {
    if (!hasProposal) return void notify.info(t('variantNeedsProposal'))
    setVariant(shownVariant === 'proposed' ? 'current' : 'proposed')
  }
  const toggleColor = () => setColorBy((c) => (c === 'temperature' ? 'velocity' : 'temperature'))

  // Shortcuts call the latest handlers without re-registering on every render.
  const live = useRef({ runNow, toggleVariant, toggleColor, stepScenario })
  live.current = { runNow, toggleVariant, toggleColor, stepScenario }
  useShortcuts(
    [
      { id: 'simulation-run', keys: 'mod+enter', group: 'project', label: t('run'), run: () => live.current.runNow() },
      { id: 'simulation-variant', keys: 'v', group: 'project', label: t('scToggleVariant'), run: () => live.current.toggleVariant() },
      { id: 'simulation-color', keys: 'c', group: 'project', label: t('scToggleColor'), run: () => live.current.toggleColor() },
      { id: 'simulation-previous-scenario', keys: ',', group: 'project', label: t('previousScenario'), run: () => live.current.stepScenario(-1) },
      { id: 'simulation-next-scenario', keys: '.', group: 'project', label: t('nextScenario'), run: () => live.current.stepScenario(1) },
    ],
    [t],
  )

  const scenarioOptions = useMemo(
    () => scenarios.map((s) => ({ value: s.id, label: s.isDesign ? t('scenarioOptionDesign', { name: scenarioName(s) }) : scenarioName(s) })),
    [scenarios, scenarioName, t],
  )
  const shownResult = staged ? stageFlow.result : resultFor(shownVariant === 'proposed' ? simulation?.proposed : simulation?.current, scenario?.id)
  const reversed = reversedTurbines(shownResult)
  // The turbines turn with the wind of the scenario shown: fast in the high wind, slower in the mean one, still in the calm.
  const spin = shownResult ? { windMs: shownResult.assumptions.turbineWindMs, fraction: shownResult.assumptions.spinFraction } : null
  // The roof as the heat source it is, and what each source inside releases, as the engine computed them.
  const roofReadings = shownResult?.roof
    ? { aboveC: shownResult.roof.outerSurfaceTempC, belowC: shownResult.roof.innerSurfaceTempC, heatFluxWm2: shownResult.roof.heatFluxWm2, outdoorC: shownResult.outdoorTempC, measured: false }
    : null
  const heatPowerKw = shownResult ? Object.fromEntries(shownResult.heatSources.map((h) => [h.id, h.powerKw])) : null

  const viewport = model ? (
    <>
      <Viewer3D
        model={model}
        proposal={shownVariant === 'proposed' ? (staged ? phases.shown : activeProposal(project)) : null}
        catalog={catalog}
        field={staged ? stageFlow.field : field}
        scenario={scenario}
        spin={spin}
        colorBy={colorBy}
        roof={roofReadings}
        heatPowerKw={heatPowerKw}
      />
      <ViewportOverlay corner="top-right">
        <Glass>
          <Segmented
            label={t('variantLabel')}
            value={shownVariant}
            onChange={setVariant}
            options={[
              { value: 'current', label: t('variantCurrent'), hint: t('variantCurrentHint'), keys: 'v', testId: 'simulation-variant-current' },
              { value: 'proposed', label: t('variantProposed'), hint: hasProposal ? t('variantProposedHint') : t('variantNeedsProposal'), keys: 'v', disabled: !hasProposal, testId: 'simulation-variant-proposed' },
            ]}
          />
        </Glass>
        {staged && (
          <Glass>
            <Segmented
              label={t('stageLabel')}
              value={phases.stage}
              onChange={phases.setStage}
              options={phases.options.map((s) => ({ value: s.value, label: t(STAGE_TEXT[s.value][0]), hint: t(STAGE_TEXT[s.value][1]), disabled: !s.proposal, testId: `simulation-stage-${s.value}` }))}
            />
          </Glass>
        )}
        <Glass>
          <span className="px-1.5 text-muted-foreground">{t('colorBy')}</span>
          <Segmented
            label={t('colorBy')}
            value={colorBy}
            onChange={setColorBy}
            options={[
              { value: 'temperature', label: t('colorTemperature'), hint: t('colorTemperatureHint'), keys: 'c' },
              { value: 'velocity', label: t('colorVelocity'), hint: t('colorVelocityHint'), keys: 'c' },
            ]}
          />
        </Glass>
        {reversed && (
          <Glass className="max-w-sm items-start gap-1.5 px-2 py-1.5 leading-snug text-warning">
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
            <span data-testid="simulation-reversed" data-inwards={reversed.inwards}>{t('reversedTurbines', { flow: f.flow(reversed.flowM3h), count: reversed.inwards, total: reversed.total })}</span>
          </Glass>
        )}
        {(staged ? stageFlow.loading : fieldLoading) && (
          <Glass className="gap-1.5 px-2 py-1.5 text-muted-foreground">
            <Spinner className="size-3.5" />
            {t('fieldLoading')}
          </Glass>
        )}
      </ViewportOverlay>
      <ScenarioBar scenario={scenario} canStep={scenarios.length > 1} onStep={stepScenario} result={shownResult ?? null} targetAch={project.parameters.targetAch} />
    </>
  ) : (
    <div className="flex h-full items-center justify-center p-6">
      <EmptyState icon={WindIcon} title={t('needsModel')} description={t('needsModelHint')}>
        <Button onClick={() => goTo('model')}>{t('goToModel')}</Button>
      </EmptyState>
    </div>
  )

  const inspector = (
    <Tabs value={tab} onValueChange={setTab} className="h-full min-h-0 gap-0">
      <div className="flex shrink-0 flex-col gap-2.5 border-b px-4 py-3">
        <SelectField aria-label={t('scenarioPicker')} value={scenario?.id ?? null} options={scenarioOptions} placeholder={t('noScenarios')} disabled={scenarios.length === 0} onChange={setScenarioId} />
        <div className="flex items-center gap-2">
          <TabsList className="flex-1">
            <TabsTrigger value="scenario">{t('tabScenario')}</TabsTrigger>
            <TabsTrigger value="results">{t('tabResults')}</TabsTrigger>
          </TabsList>
          <Tip label={blocked?.text ?? t('runHint')} keys={blocked ? undefined : 'mod+enter'}>
            <span className="inline-flex">
              <Button data-testid="simulate-run" disabled={!!blocked || sim.running} onClick={runNow}>
                {sim.running ? <Spinner /> : <PlayIcon />}
                {t('run')}
              </Button>
            </span>
          </Tip>
        </div>
      </div>
      {blocked && (
        <div className="shrink-0 px-4 pt-4">
          <BlockerNotice blocker={blocked} />
        </div>
      )}
      <TabsContent value="scenario" className="flex min-h-0 flex-col">
        <InspectorBody>{scenario && model ? <ScenarioPanel scenario={scenario} model={model} onChange={changeScenario} /> : <p className="text-sm text-muted-foreground">{t('scenarioTabEmpty')}</p>}</InspectorBody>
      </TabsContent>
      <TabsContent value="results" className="flex min-h-0 flex-col">
        <InspectorBody>
          <ResultsPanel
            simulation={blocked ? null : simulation}
            running={sim.running}
            error={blocked ? null : sim.error}
            scenarios={scenarios}
            scenario={scenario}
            variant={shownVariant}
            targetAch={project.parameters.targetAch}
            maxIndoorTempC={project.parameters.maxIndoorTempC}
            field={field}
            catalog={catalog}
            model={model}
            onSelectScenario={setScenarioId}
          />
        </InspectorBody>
      </TabsContent>
    </Tabs>
  )

  return (
    <div className="h-full" data-testid="simulation-step">
      <StepSplit viewport={viewport} inspector={inspector} inspectorLabel={t('inspectorLabel')} />
    </div>
  )
}
