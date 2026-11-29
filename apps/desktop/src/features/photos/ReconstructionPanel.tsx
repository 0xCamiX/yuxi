// AI reconstruction: what it needs, what it will cost, its progress and its
// result. The job runs in the core; this panel starts it and polls its state.

import { useEffect, useRef, useState } from 'react'
import { ArrowRightIcon, CircleCheckIcon, CircleIcon, SparklesIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { KeyValue, Notice, Section, Spinner } from '@yuxi/ui/components/fields'
import { useMessage, useT } from '@yuxi/ui/i18n'
import { hasRole } from '@yuxi/ui/lib/format'
import type { Estimate, JobState, ProjectBundle } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { Progress } from '@/components/ui/progress'
import { ApiError, call } from '@/lib/api'
import { notify } from '@/lib/notify'
import { navigate, routes } from '@/lib/routes'
import { useShortcuts } from '@/lib/shortcuts'
import { useProject } from '@/stores/project'
import { useSession } from '@/stores/session'
import { useWorkspaceNav } from '@/features/workspace/navigation'
import { ReasonTip } from '@/features/workspace/ReasonTip'
import { hasSiteMeasurements } from '@/features/workspace/step-state'

const POLL_MS = 1500

interface Requirement {
  met: boolean
  label: string
  /** How to meet it, when it is not. */
  action?: { label: string; run: () => void }
  note?: string
}

/** Share of the bar each stage fills: the per-photo analysis is most of the wait. */
function progressOf(job: JobState): number {
  if (job.stage === 'analysis') return job.total > 0 ? (70 * job.done) / job.total : 4
  if (job.stage === 'fusion') return 80
  return job.stage === 'validation' ? 95 : 100
}

export function ReconstructionPanel({ bundle }: { bundle: ProjectBundle }) {
  const t = useT('photos')
  const te = useT('enums')
  const say = useMessage()
  const f = useUnits()
  const refresh = useProject((s) => s.refresh)
  const goTo = useWorkspaceNav((s) => s.goTo)
  const lists = useSession((s) => s.lists)
  const credential = useSession((s) => s.info?.aiCredential.configured ?? false)
  const isAdmin = useSession((s) => hasRole(s.info?.session?.role, 'admin'))
  const { project, photos, spentUsd } = bundle
  const projectId = project.id
  const [estimate, setEstimate] = useState<Estimate | null>(null)
  const [job, setJob] = useState<JobState | null>(bundle.job)
  const [starting, setStarting] = useState(false)
  const [budgetError, setBudgetError] = useState<ApiError | null>(null)

  // The estimate changes with the photos included and with the budget.
  const signature = photos.map((p) => `${p.id}${p.included ? 1 : 0}${p.analysis ? 1 : 0}`).join('|')
  useEffect(() => {
    let current = true
    call('recon_estimate', { projectId }).then(
      (e) => {
        if (!current) return
        setEstimate(e)
        // A raised budget or fewer photos lifts a refusal the core gave earlier.
        if (!e.exceedsBudget) setBudgetError(null)
      },
      () => current && setEstimate(null),
    )
    return () => {
      current = false
    }
  }, [projectId, signature, project.aiBudgetUsd, spentUsd])

  // The bundle's copy of the job is as old as the last refresh: ask the core on arrival, and
  // bring the model in if the analysis finished while another step was showing.
  const modelVersion = useRef(bundle.model?.version.version ?? 0)
  modelVersion.current = bundle.model?.version.version ?? 0
  useEffect(() => {
    let current = true
    call('recon_status', { projectId })
      .then((state) => {
        if (!current || !state) return
        setJob(state)
        if (!state.active && state.stage === 'done' && (state.version ?? 0) > modelVersion.current) refresh().catch(() => undefined)
      })
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [projectId, refresh])

  // Follow the running job.
  const active = job?.active ?? false
  useEffect(() => {
    if (!active) return
    let current = true
    const timer = window.setInterval(async () => {
      const state = await call('recon_status', { projectId }).catch(() => null)
      if (!state || !current) return
      setJob(state)
      if (state.active) return
      window.clearInterval(timer)
      await refresh().catch(() => undefined)
    }, POLL_MS)
    return () => {
      current = false
      window.clearInterval(timer)
    }
  }, [active, projectId, refresh])

  const included = photos.filter((p) => p.included).length
  const requirements: Requirement[] = [
    { met: hasSiteMeasurements(bundle), label: t('needMeasurements'), action: { label: t('goToSite'), run: () => goTo('site') } },
    { met: project.consent.granted, label: t('needConsent'), action: { label: t('goToSite'), run: () => goTo('site') } },
    { met: credential, label: t('needCredential'), ...(isAdmin ? { action: { label: t('openSettings'), run: () => navigate(routes.settings()) } } : { note: t('askAdmin') }) },
    { met: included > 0, label: t('needPhotos') },
  ]
  const ready = requirements.every((r) => r.met)
  const overBudget = budgetError !== null || (estimate?.exceedsBudget ?? false)
  const blocked = !ready ? t('analyseBlocked') : overBudget && !isAdmin ? t('budgetOther') : null

  const start = async () => {
    if (active) return notify.info(t('analyseRunning'))
    if (blocked) return notify.info(blocked)
    if (starting) return
    setStarting(true)
    try {
      const started = await call('recon_start', { projectId, authorize: overBudget && isAdmin })
      setBudgetError(null)
      setJob({ active: true, stage: 'analysis', done: 0, total: started.photosToAnalyze, lastPhoto: '', error: null, version: null, summary: '' })
    } catch (e) {
      // The estimate on screen may be stale: the core has the last word on the budget.
      if (e instanceof ApiError && e.code === 'budget_exceeded') setBudgetError(e)
      else notify.error(e)
    } finally {
      setStarting(false)
    }
  }
  const startRef = useRef(start)
  startRef.current = start
  useShortcuts([{ id: 'recon-start', keys: 'mod+enter', group: 'project', label: t('scAnalyse'), run: () => startRef.current() }], [t])

  return (
    <Section title={t('reconTitle')} description={t('reconDescription')}>
      <div className="flex flex-col gap-3" data-testid="recon-panel">
        <ul className="flex flex-col gap-1.5">
          {requirements.map((r) => (
            <li key={r.label} className="flex items-start gap-2 text-sm" data-met={r.met}>
              {r.met ? <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-success" aria-label={t('met')} /> : <CircleIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-label={t('unmet')} />}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={r.met ? 'text-muted-foreground' : undefined}>{r.label}</span>
                {!r.met && r.note && <span className="text-xs text-muted-foreground">{r.note}</span>}
              </span>
              {!r.met && r.action && (
                <Button variant="link" size="xs" className="h-auto shrink-0 p-0" onClick={r.action.run}>
                  {r.action.label}
                </Button>
              )}
            </li>
          ))}
        </ul>

        {estimate && included > 0 && (
          <KeyValue
            className="rounded-lg border bg-muted/30 px-3 py-2"
            items={[
              [t('estimatePhotos'), t('estimatePhotosValue', { pending: f.num(estimate.photosToAnalyze), total: f.num(estimate.photos) })],
              [t('estimateCost'), <b className="font-semibold">{f.money(estimate.costUsd, 'USD')}</b>],
              [t('estimateSpent'), `${f.money(estimate.spentUsd, 'USD')} / ${f.money(estimate.budgetUsd, 'USD')}`],
              [t('estimateModel'), lists?.aiModels.find((m) => m.id === estimate.model)?.name ?? estimate.model],
            ]}
          />
        )}

        {overBudget && !active && (
          <Notice tone="warning" title={t('budgetTitle')}>
            {budgetError && `${say(budgetError)} `}
            {isAdmin ? t('budgetAdmin') : t('budgetOther')}
          </Notice>
        )}

        {job?.active ? (
          <div className="flex flex-col gap-1.5" role="status" data-testid="recon-progress" data-stage={job.stage}>
            <Progress value={progressOf(job)} />
            <p className="flex items-center gap-2 text-sm">
              <Spinner className="size-3.5" />
              <span className="font-medium">{job.stage ? te.dyn(`jobStage.${job.stage}`) : t('preparing')}</span>
              {job.stage === 'analysis' && job.total > 0 && <span className="text-muted-foreground tabular-nums">{t('progressCount', { done: f.num(job.done), total: f.num(job.total) })}</span>}
            </p>
            {job.lastPhoto && <p className="text-xs text-muted-foreground">{t('lastPhoto', { label: job.lastPhoto })}</p>}
          </div>
        ) : (
          <ReasonTip reason={blocked} keys="mod+enter" label={t('scAnalyse')} className="flex w-full">
            <Button className="w-full" disabled={blocked !== null || starting} onClick={start} data-testid="recon-start">
              {starting ? <Spinner /> : <SparklesIcon />}
              {overBudget && isAdmin ? t('authorize') : bundle.model ? t('analyseAgain') : t('analyse')}
            </Button>
          </ReasonTip>
        )}

        {job && !job.active && job.stage === 'done' && (
          <Notice
            tone="success"
            title={t('doneTitle', { version: job.version ?? bundle.model?.version.version ?? '' })}
            action={
              <Button size="sm" onClick={() => goTo('model')} data-testid="recon-go-model">
                {t('reviewModel')}
                <ArrowRightIcon />
              </Button>
            }
          >
            {job.summary && <span className="mb-1 block">{job.summary}</span>}
            {t('doneText')}
          </Notice>
        )}
        {job && !job.active && job.stage === 'error' && (
          <Notice tone="danger" title={t('errorTitle')}>
            {job.error && say(job.error)}
            {job.error?.code === 'network' && ` ${t('errorNetwork')}`}
          </Notice>
        )}

        <p className="text-xs text-muted-foreground">{t('noRecharge')}</p>
      </div>
    </Section>
  )
}
