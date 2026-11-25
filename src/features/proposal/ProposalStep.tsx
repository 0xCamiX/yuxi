// Proposal step: the core recommends turbine layouts sized by simulation; the
// advisor adopts one and adjusts it (quantities, models, layout, louvers). The
// viewport shows the result in 3D or as a roof plan where turbines are dragged.

import { useEffect, useMemo, useRef, useState } from 'react'
import { FanIcon, SparklesIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EmptyState, Spinner, Tip } from '@/components/fields'
import { confirm } from '@/components/shell'
import { BlockerNotice, useBlocker } from '@/features/simulation/blocker'
import { useSimulation } from '@/features/simulation/useSimulation'
import { InspectorBody, StepSplit } from '@/features/workspace/layout'
import { useWorkspaceNav } from '@/features/workspace/navigation'
import { useT } from '@/i18n'
import { call } from '@/lib/api'
import { attempt, notify } from '@/lib/notify'
import { useDraft } from '@/lib/save-queue'
import { useShortcuts } from '@/lib/shortcuts'
import type { Alternative, LayoutStrategy, Proposal, Recommendation, TurbineGroup } from '@/lib/types'
import { useUnits } from '@/lib/units'
import { useCatalog } from '@/stores/catalog'
import { useBundle, useProject } from '@/stores/project'
import { useSession } from '@/stores/session'
import { ProposalEditor } from './ProposalEditor'
import { newGroup, newLouver, throatOf } from './proposal-utils'
import { ProposalViewport, type ProposalView } from './ProposalViewport'
import { RecommendationPanel } from './RecommendationPanel'

export default function ProposalStep() {
  const t = useT('proposal')
  const f = useUnits()
  const bundle = useBundle()
  const project = bundle.project
  const model = bundle.model?.model ?? null
  const saveProject = useProject((s) => s.saveProject)
  const goTo = useWorkspaceNav((s) => s.goTo)
  const currency = useSession((s) => s.info?.currency ?? 'USD')
  const catalog = useCatalog((s) => s.catalog)
  const loadCatalog = useCatalog((s) => s.load)
  useEffect(() => {
    loadCatalog()
  }, [loadCatalog])

  const blocked = useBlocker()
  const draft = useDraft(project, saveProject, notify.error)
  const proposal = draft.value.proposal
  // Async edits (layout requests) must build on the newest draft, not on the render that started them.
  const latest = useRef(proposal)
  latest.current = proposal
  const sim = useSimulation(!blocked)

  const [recommendation, setRecommendation] = useState<Recommendation | null>(null)
  const [recommending, setRecommending] = useState(false)
  const [recommendError, setRecommendError] = useState<unknown>(null)
  const [tick, setTick] = useState(0)
  const [tab, setTab] = useState(project.proposal ? 'proposal' : 'recommendation')
  const [view, setView] = useState<ProposalView>('3d')
  const [selectedGroup, setSelectedGroup] = useState(0)
  const [previewId, setPreviewId] = useState<string | null>(null)

  // The recommendation depends on the model, the scenarios, the target and the site: not on the proposal in use.
  const projectId = project.id
  const signature = useMemo(
    () => `${bundle.model?.version.version ?? 0}|${JSON.stringify([project.scenarios, project.parameters, project.location.altitudeM, project.location.terrain, project.location.shelter])}`,
    [bundle.model?.version.version, project.scenarios, project.parameters, project.location],
  )
  const ready = !blocked
  useEffect(() => {
    if (!ready) return setRecommending(false)
    let current = true
    setRecommending(true)
    call('recommend', { projectId })
      .then((r) => {
        if (!current) return
        setRecommendation(r)
        setRecommendError(null)
      })
      .catch((e: unknown) => {
        if (!current) return
        setRecommendation(null)
        setRecommendError(e)
      })
      .finally(() => {
        if (current) setRecommending(false)
      })
    return () => {
      current = false
    }
  }, [ready, projectId, signature, tick])

  const preview = recommendation?.alternatives.find((a) => a.id === previewId) ?? null
  const group = Math.min(selectedGroup, Math.max(0, (proposal?.groups.length ?? 1) - 1))

  const changeProposal = (mutate: (p: Proposal) => void) =>
    draft.change((p) => {
      if (p.proposal) mutate(p.proposal)
    })

  const recommend = () => {
    if (blocked) return void notify.info(blocked.text)
    setTab('recommendation')
    // Pending edits go first: the core recommends for what is saved.
    draft.flush().then(() => setTick((n) => n + 1))
  }
  const apply = (alternative: Alternative) => {
    draft.change((p) => (p.proposal = structuredClone(alternative.proposal)))
    setPreviewId(null)
    setSelectedGroup(0)
    notify.success(t('applied'), t('appliedHint'))
  }
  const remove = async () => {
    if (!(await confirm({ title: t('removeTitle'), description: t('removeText'), confirmLabel: t('removeConfirm'), destructive: true }))) return
    draft.change((p) => (p.proposal = null))
    setTab('recommendation')
  }

  // Each layout request supersedes the one before it (typing "12" asks for 1, then for 12).
  const layoutRequest = useRef(0)
  /** Applies model, quantity or strategy changes and asks the core for new positions. */
  const redistribute = async (index: number, changes: Partial<TurbineGroup> = {}) => {
    const base = latest.current?.groups[index]
    if (!base || !model) return
    const next = { ...base, ...changes }
    // A hand-made layout cannot be recomputed: fall back to the default strategy.
    const strategy: LayoutStrategy = next.strategy === 'manual' ? 'ridge' : next.strategy
    const request = ++layoutRequest.current
    const positions = await call('turbines_layout', { model, quantity: next.quantity, throatCm: throatOf(catalog, next.modelId), strategy })
    if (request !== layoutRequest.current) return
    changeProposal((p) => {
      if (p.groups[index]) Object.assign(p.groups[index], changes, { strategy, positions })
    })
  }
  const move = (groupIndex: number, unit: number, position: [number, number]) =>
    changeProposal((p) => {
      const g = p.groups[groupIndex]
      if (!g?.positions[unit]) return
      g.strategy = 'manual'
      g.positions[unit] = position
    })
  const addGroup = () =>
    attempt(async () => {
      const fresh = newGroup(latest.current, catalog)
      if (!fresh || !model) return void notify.warning(t('noActiveModels'))
      fresh.positions = await call('turbines_layout', { model, quantity: fresh.quantity, throatCm: throatOf(catalog, fresh.modelId), strategy: fresh.strategy })
      draft.change((p) => {
        if (p.proposal) p.proposal.groups.push(fresh)
        else p.proposal = { title: '', groups: [fresh], inletLouvers: [], note: '' }
      })
      setSelectedGroup(latest.current?.groups.length ?? 0)
      setTab('proposal')
    })
  const addLouver = () =>
    changeProposal((p) => {
      const louver = model && newLouver(model, p)
      if (louver) p.inletLouvers.push(louver)
    })
  const redistributeSelected = () => {
    if (preview || !latest.current?.groups[group]) return void notify.info(t('redistributeNeedsProposal'))
    attempt(() => redistribute(group), { success: t('redistributed') })
  }

  // Shortcuts call the latest handlers without re-registering on every render.
  const live = useRef({ recommend, redistributeSelected })
  live.current = { recommend, redistributeSelected }
  useShortcuts(
    [
      { id: 'proposal-recommend', keys: 'mod+enter', group: 'project', label: t('recommend'), run: () => live.current.recommend() },
      { id: 'proposal-redistribute', keys: 'r', group: 'project', label: t('scRedistribute'), run: () => live.current.redistributeSelected() },
      { id: 'proposal-view', keys: 'v', group: 'project', label: t('scToggleView'), run: () => setView((v) => (v === '3d' ? 'plan' : '3d')) },
    ],
    [t],
  )

  const viewport = model ? (
    <ProposalViewport
      model={model}
      catalog={catalog}
      proposal={proposal}
      preview={preview}
      view={view}
      onView={setView}
      selectedGroup={group}
      onSelectGroup={setSelectedGroup}
      onMove={move}
      onApply={apply}
      onStopPreview={() => setPreviewId(null)}
    />
  ) : (
    <div className="flex h-full items-center justify-center p-6">
      <EmptyState icon={FanIcon} title={blocked?.text ?? ''} description={blocked?.hint}>
        <Button onClick={() => goTo('model')}>{blocked?.action}</Button>
      </EmptyState>
    </div>
  )

  const inspector = (
    <Tabs value={tab} onValueChange={setTab} className="h-full min-h-0 gap-0">
      <div className="flex shrink-0 flex-col gap-2.5 border-b px-4 py-3">
        <p className="text-xs leading-snug text-muted-foreground">
          {recommendation
            ? t('summary', { target: f.num(recommendation.targetAch, 1), volume: f.volume(recommendation.volumeM3), flow: f.flow(recommendation.requiredFlowM3h) })
            : t('summaryEmpty')}
        </p>
        <div className="flex items-center gap-2">
          <TabsList className="flex-1">
            <TabsTrigger value="recommendation">{t('tabRecommendation')}</TabsTrigger>
            <TabsTrigger value="proposal">{t('tabProposal')}</TabsTrigger>
          </TabsList>
          <Tip label={blocked?.text ?? t('recommendHint')} keys={blocked ? undefined : 'mod+enter'}>
            <span className="inline-flex">
              <Button data-testid="proposal-recommend" disabled={!!blocked || recommending} onClick={recommend}>
                {recommending ? <Spinner /> : <SparklesIcon />}
                {t('recommend')}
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
      <TabsContent value="recommendation" className="flex min-h-0 flex-col">
        <InspectorBody>
          {!blocked && (
            <RecommendationPanel
              recommendation={recommendation}
              loading={recommending}
              error={recommendError}
              scenarios={draft.value.scenarios}
              proposal={proposal}
              currency={currency}
              previewId={previewId}
              onPreview={setPreviewId}
              onApply={apply}
            />
          )}
        </InspectorBody>
      </TabsContent>
      <TabsContent value="proposal" className="flex min-h-0 flex-col">
        <InspectorBody>
          {proposal && model ? (
            <ProposalEditor
              proposal={proposal}
              model={model}
              catalog={catalog}
              currency={currency}
              scenarios={draft.value.scenarios}
              simulation={sim.simulation}
              simulating={sim.running || draft.state !== 'saved'}
              selectedGroup={group}
              onSelectGroup={setSelectedGroup}
              onChange={changeProposal}
              onRedistribute={(index, changes) => void attempt(() => redistribute(index, changes))}
              onAddGroup={addGroup}
              onAddLouver={addLouver}
              onRemove={remove}
              onOpenPlan={() => setView('plan')}
            />
          ) : (
            <EmptyState icon={FanIcon} title={t('noProposalTitle')} description={t('noProposalText')}>
              <Button onClick={() => setTab('recommendation')}>{t('seeRecommendation')}</Button>
              <Button variant="outline" disabled={!model} data-testid="proposal-start-manual" onClick={addGroup}>
                {t('startManual')}
              </Button>
            </EmptyState>
          )}
        </InspectorBody>
      </TabsContent>
    </Tabs>
  )

  return (
    <div className="h-full" data-testid="proposal-step">
      <StepSplit viewport={viewport} inspector={inspector} inspectorLabel={t('inspectorLabel')} />
    </div>
  )
}
