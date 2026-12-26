// Step 4: the climate of the site and the scenarios the simulation runs. The
// climate belongs to the core (download or city preset); the scenarios are an
// auto-saved draft the advisor corrects with what was seen on the visit.

import { useEffect, useRef, useState } from 'react'
import { Button } from '@yuxi/ui/components/ui/button'
import { useT } from '@yuxi/ui/i18n'
import type { Project, WeatherProviderId } from '@yuxi/ui/lib/types'
import { call } from '@/lib/api'
import { attempt, notify } from '@/lib/notify'
import { useDraft } from '@/lib/save-queue'
import { useShortcuts } from '@/lib/shortcuts'
import { useBundle, useProject } from '@/stores/project'
import { StepScroll } from '@/features/workspace/layout'
import { useWorkspaceNav } from '@/features/workspace/navigation'
import { ClimateSection, type ClimateTask } from './ClimateSection'
import { ScenariosSection } from './ScenariosSection'

/** A new custom scenario starts as a copy of the design one, so only what differs needs typing. */
function addCustomScenario(project: Project, name: (n: number) => string) {
  const base = project.scenarios.find((s) => s.isDesign) ?? project.scenarios[0]
  let n = 1
  while (project.scenarios.some((s) => s.id === `custom-${n}`)) n++
  project.scenarios.push({
    id: `custom-${n}`,
    name: name(n),
    kind: 'custom',
    month: null,
    windKmh: base?.windKmh ?? 5,
    windDirectionDeg: base?.windDirectionDeg ?? 90,
    outdoorTempC: base?.outdoorTempC ?? 25,
    solarRadiationWm2: base?.solarRadiationWm2 ?? 700,
    dailyMeanTempC: base?.dailyMeanTempC ?? null,
    occupancy: 1,
    openingStates: { ...(base?.openingStates ?? {}) },
    isDesign: false,
  })
}

export default function ClimateStep() {
  const t = useT('climate')
  const bundle = useBundle()
  const saveProject = useProject((s) => s.saveProject)
  const run = useProject((s) => s.run)
  const goTo = useWorkspaceNav((s) => s.goTo)
  const { value: project, change, flush } = useDraft(bundle.project, saveProject, (e) => notify.error(e))
  const projectId = bundle.project.id
  const [busy, setBusy] = useState<ClimateTask | null>(null)
  const [provider, setProvider] = useState<WeatherProviderId | null>(null)

  useEffect(() => {
    let current = true
    call('settings_get').then(
      (s) => current && setProvider(s.weather.provider),
      () => undefined,
    )
    return () => {
      current = false
    }
  }, [])

  const coreTask = async (kind: ClimateTask, task: () => Promise<void>, success: string) => {
    if (busy) return
    setBusy(kind)
    // What the advisor was typing is saved first, so the core starts from it.
    await flush()
    await attempt(task, { success })
    setBusy(null)
  }
  const download = () => coreTask('download', () => run('climate_download', { projectId }), t('downloaded'))
  const useCity = (city: string) => coreTask('city', () => run('climate_use_city', { projectId, city }), t('cityLoaded', { city }))
  const designMonth = (month: number | null) => coreTask('scenarios', () => run('scenarios_generate', { projectId, month }), t('scenariosUpdated'))
  const dayNight = (include: boolean) => coreTask('day-night', () => run('scenarios_day_night', { projectId, include }), t('scenariosUpdated'))
  const addScenario = () => change((p) => addCustomScenario(p, (n) => t('customName', { n })))

  const hasPoint = project.location.lat !== null && project.location.lon !== null
  const actions = useRef({ download, addScenario, hasPoint })
  actions.current = { download, addScenario, hasPoint }
  useShortcuts(
    [
      { id: 'climate-download', keys: 'mod+enter', group: 'project', label: t('scDownload'), run: () => (actions.current.hasPoint ? actions.current.download() : notify.info(t('needCoordinatesShort'))) },
      { id: 'scenario-add', keys: 'n', group: 'project', label: t('scAddScenario'), run: () => actions.current.addScenario() },
    ],
    [t],
  )

  const hasOpenings = (bundle.model?.model.openings.length ?? 0) > 0
  return (
    <StepScroll width="wide">
      <div className="flex flex-col gap-4" data-testid="climate-step">
        <header className="flex flex-col gap-0.5">
          <h2 className="text-base font-semibold">{t('title')}</h2>
          <p className="text-sm text-muted-foreground">{t('description')}</p>
        </header>
        {/* The climate and the design month come from the saved project; the location may still be a draft. */}
        <ClimateSection project={{ ...bundle.project, location: project.location, scenarios: project.scenarios }} provider={provider} busy={busy} onDownload={download} onUseCity={useCity} onDesignMonth={designMonth} />
        <ScenariosSection scenarios={project.scenarios} busy={busy !== null} change={change} onAdd={addScenario} onDayNight={dayNight} />
        {hasOpenings && project.scenarios.length > 0 && (
          <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground" data-testid="climate-openings">
            {t('openingsElsewhere')}
            <Button variant="link" size="sm" className="h-auto p-0" onClick={() => goTo('simulation')}>
              {t('goToSimulation')}
            </Button>
          </p>
        )}
      </div>
    </StepScroll>
  )
}
