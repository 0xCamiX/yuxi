// The project workspace: a compact header, the stepper and the active step
// filling the rest of the window. The step shown is mirrored in the `step`
// query parameter, so a reload or a link lands on the same place.

import { Component, lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { cn } from 'cn'
import { DownloadIcon, FolderSearchIcon, Share2Icon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { EmptyState, ErrorState, LoadingState, Pill, Spinner, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { ProjectBundle } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { AppShell, useChrome } from '@/components/shell'
import { ApiError } from '@/lib/api'
import { attempt, notify } from '@/lib/notify'
import { navigate, PROJECT_STEPS, queryParam, routes, setQueryParam, type ProjectStep } from '@/lib/routes'
import { useShortcuts } from '@/lib/shortcuts'
import { useProject } from '@/stores/project'
import ClimateStep from '@/features/climate/ClimateStep'
import PhotosStep from '@/features/photos/PhotosStep'
import { exportProject } from '@/features/projects/export'
import { useShareDialog } from '@/features/share/store'
import { STATUS_TONE } from '@/features/projects/status'
import SiteStep from '@/features/site/SiteStep'
import { useWorkspaceNav } from './navigation'
import { initialStep, isStep, stepStatuses } from './step-state'
import { Stepper } from './Stepper'

// The steps with a 3D viewport or the PDF writer load when first opened.
const STEP_VIEWS: Record<ProjectStep, ComponentType> = {
  site: SiteStep,
  photos: PhotosStep,
  model: lazy(() => import('@/features/model-editor/ModelStep')),
  climate: ClimateStep,
  simulation: lazy(() => import('@/features/simulation/SimulationStep')),
  proposal: lazy(() => import('@/features/proposal/ProposalStep')),
  report: lazy(() => import('@/features/report/ReportStep')),
}

const STEP_LABEL = { site: 'stepSite', photos: 'stepPhotos', model: 'stepModel', climate: 'stepClimate', simulation: 'stepSimulation', proposal: 'stepProposal', report: 'stepReport' } as const

/** A step that fails to render must not take the header and the other steps with it. */
class StepBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null }
  static getDerivedStateFromError(error: unknown) {
    return { error }
  }
  render() {
    if (this.state.error) return <ErrorState error={this.state.error} onRetry={() => this.setState({ error: null })} />
    return this.props.children
  }
}

function ProjectHeader({ bundle }: { bundle: ProjectBundle }) {
  const t = useT('workspace')
  const tp = useT('projects')
  const te = useT('enums')
  const f = useUnits()
  const [exporting, setExporting] = useState(false)
  const { project, spentUsd } = bundle

  const exportNow = async () => {
    if (exporting) return
    setExporting(true)
    const path = await attempt(() => exportProject(project, { title: tp('exportTitle'), fallbackName: tp('exportFallbackName') }))
    setExporting(false)
    if (path) notify.success(tp('exported'), path)
  }
  // The share dialog lives in the Report step, where the 3D captures of its preview are.
  const ts = useT('share')
  const share = () => {
    useWorkspaceNav.getState().goTo('report')
    useShareDialog.getState().setOpen(true)
  }
  const exportRef = useRef(exportNow)
  exportRef.current = exportNow
  useShortcuts([{ id: 'project-export', keys: 'mod+e', group: 'project', label: t('scExport'), run: () => exportRef.current() }], [t])

  const context = [project.client.name, project.location.city].filter(Boolean).join(' · ')
  const overBudget = spentUsd >= project.aiBudgetUsd && spentUsd > 0
  return (
    <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-2.5 pb-1.5" data-testid="project-header">
      <div className="flex min-w-0 flex-1 items-baseline gap-x-3 gap-y-0.5">
        <h1 className="truncate text-base leading-tight font-semibold" data-testid="project-name">
          {project.name}
        </h1>
        <Pill tone={STATUS_TONE[project.status]} className="self-center">
          {te.dyn(`status.${project.status}`)}
        </Pill>
        {context && <span className="hidden min-w-0 truncate text-sm text-muted-foreground md:inline">{context}</span>}
      </div>
      <Tip label={overBudget ? t('aiSpendOver') : t('aiSpendHint')} side="bottom">
        <span tabIndex={0} className={cn('rounded-sm text-xs tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-ring/50', overBudget ? 'text-warning' : 'text-muted-foreground')} data-testid="project-ai-spend">
          {t('aiSpend', { spent: f.money(spentUsd, 'USD'), budget: f.money(project.aiBudgetUsd, 'USD') })}
        </span>
      </Tip>
      <Tip label={ts('shareButtonHint')} side="bottom">
        <Button variant="outline" size="sm" onClick={share} data-testid="project-share">
          <Share2Icon />
          {ts('shareButton')}
        </Button>
      </Tip>
      <Tip label={t('exportHint')} keys="mod+e" side="bottom">
        <Button variant="outline" size="sm" onClick={exportNow} disabled={exporting} data-testid="project-export">
          {exporting ? <Spinner /> : <DownloadIcon />}
          {t('export')}
        </Button>
      </Tip>
    </div>
  )
}

function OpenProject({ bundle }: { bundle: ProjectBundle }) {
  const t = useT('workspace')
  const step = useWorkspaceNav((s) => s.step)
  const projectId = bundle.project.id
  const statuses = useMemo(() => stepStatuses(bundle, t), [bundle, t])
  const [synced, setSynced] = useState(false)

  // Address -> step once the project is known (and on back/forward); afterwards step -> address.
  const latest = useRef({ bundle, statuses })
  latest.current = { bundle, statuses }
  useEffect(() => {
    const { goTo } = useWorkspaceNav.getState()
    const fromAddress = queryParam('step')
    goTo(isStep(fromAddress) ? fromAddress : initialStep(latest.current.bundle, latest.current.statuses))
    setSynced(true)
    const onHistory = () => {
      const wanted = queryParam('step')
      if (isStep(wanted)) goTo(wanted)
    }
    window.addEventListener('popstate', onHistory)
    return () => window.removeEventListener('popstate', onHistory)
  }, [projectId])
  useEffect(() => {
    if (synced && queryParam('step') !== step) setQueryParam('step', step)
  }, [synced, step])

  useShortcuts(
    [
      ...PROJECT_STEPS.flatMap((id, i) => {
        const shortcut = { id: `step-${id}`, group: 'project' as const, label: t('scGoToStep', { step: t(STEP_LABEL[id]) }), run: () => useWorkspaceNav.getState().goTo(id) }
        // The plain digit goes last, so it is the one the command palette shows.
        return [
          { ...shortcut, keys: `mod+${i + 1}` },
          { ...shortcut, keys: String(i + 1) },
        ]
      }),
      { id: 'step-previous', keys: '[', group: 'project', label: t('scPreviousStep'), run: () => useWorkspaceNav.getState().previous() },
      { id: 'step-next', keys: ']', group: 'project', label: t('scNextStep'), run: () => useWorkspaceNav.getState().next() },
    ],
    [t],
  )

  const View = STEP_VIEWS[step]
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="workspace">
      <div className="shrink-0 border-b bg-background">
        <ProjectHeader bundle={bundle} />
        <Stepper steps={PROJECT_STEPS.map((id) => ({ id, label: t(STEP_LABEL[id]), status: statuses[id] }))} active={step} onSelect={useWorkspaceNav.getState().goTo} />
      </div>
      {/* The key restarts the step when the project or the step changes. */}
      <div key={`${projectId}-${step}`} className="min-h-0 flex-1 overflow-hidden" data-testid="step-body" data-step={step}>
        {synced && (
          <StepBoundary>
            <Suspense fallback={<LoadingState />}>
              <View />
            </Suspense>
          </StepBoundary>
        )}
      </div>
    </div>
  )
}

function Workspace() {
  const t = useT('workspace')
  const ts = useT('shell')
  const id = useMemo(() => queryParam('id'), [])
  const bundle = useProject((s) => s.bundle)
  const status = useProject((s) => s.status)
  const error = useProject((s) => s.error)
  const open = useProject((s) => s.open)

  useEffect(() => {
    if (id) open(id)
  }, [id, open])

  const loaded = bundle && bundle.project.id === id ? bundle : null
  const notFound = !id || (status === 'error' && error instanceof ApiError && error.code === 'not_found')
  useChrome([{ label: ts('navProjects'), href: routes.projects() }, { label: loaded ? loaded.project.name : notFound ? t('notFoundTitle') : t('loadingProject') }])

  if (loaded) return <OpenProject bundle={loaded} />
  if (notFound) {
    return (
      <div className="flex h-full items-center justify-center p-6" data-testid="project-not-found">
        <EmptyState icon={FolderSearchIcon} title={t('notFoundTitle')} description={t('notFoundText')} className="border-none">
          <Button onClick={() => navigate(routes.projects())}>{t('backToProjects')}</Button>
        </EmptyState>
      </div>
    )
  }
  if (status === 'error') return <ErrorState error={error} onRetry={() => id && open(id)} />
  return <LoadingState label={t('loadingProject')} />
}

export default function WorkspaceScreen() {
  return (
    <AppShell section="projects">
      <Workspace />
    </AppShell>
  )
}
