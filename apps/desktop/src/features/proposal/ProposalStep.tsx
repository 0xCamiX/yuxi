// Proposal step: the core recommends turbine layouts sized by simulation; the
// advisor adopts one and adjusts it (quantities, models, layout, louvers,
// supply fans, thermal paint). A project keeps several proposals: drafts to compare and one
// final choice. The viewport shows the open one in 3D or as a roof plan where
// turbines are dragged.

import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDownIcon, FanIcon, LayersIcon, PlusIcon, RefreshCwIcon, SparklesIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { hasUnit, type PlanMove, type PlanUnit } from '@yuxi/ui/features/proposal/plan-selection'
import { EmptyState, Notice, SelectField, Spinner, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { Alternative, FanSpec, LayoutStrategy, Opening, PhaseFocus, Proposal, ProposalsComparison, Recommendation, SupplyFan, TurbineGroup, WallSpot } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { confirm } from '@/components/shell'
import { BlockerNotice, useBlocker } from '@/features/simulation/blocker'
import { useSimulation } from '@/features/simulation/useSimulation'
import { useAirBalance } from '@/features/air/useAirBalance'
import { InspectorBody, StepSplit } from '@/features/workspace/layout'
import { useWorkspaceNav } from '@/features/workspace/navigation'
import { call } from '@/lib/api'
import { attempt, notify } from '@/lib/notify'
import { joinPhases as sumPhases, secondPhase, turbinePositions } from '@/lib/phase-split'
import { activeProposal, addProposal, firstPhaseOf, removeProposal, setFinalProposal } from '@/lib/proposals'
import { useDraft } from '@/lib/save-queue'
import { useShortcuts } from '@/lib/shortcuts'
import { useCatalog } from '@/stores/catalog'
import { useBundle, useProject } from '@/stores/project'
import { useSession } from '@/stores/session'
import { ProposalEditor } from './ProposalEditor'
import { PhaseDialog } from './PhaseDialog'
import { ProposalOptions } from './ProposalOptions'
import type { FanChoice } from './InstalledFansEditor'
import { MAX_TURBINES, newGroup, newLouver, newSupplyFan, proposalTitle, throatOf } from './proposal-utils'
import { ProposalViewport, type ProposalView } from './ProposalViewport'
import { usePhaseStages } from './stages'
import { RecommendationPanel } from './RecommendationPanel'

const KEEP_MANUAL_KEY = 'yuxi.proposal.keepManual'
/** Two units closer than this are the same spot. */
const SAME_SPOT_M = 0.25

export default function ProposalStep() {
  const t = useT('proposal')
  const ta = useT('air')
  const f = useUnits()
  const bundle = useBundle()
  const project = bundle.project
  const model = bundle.model?.model ?? null
  const saveProject = useProject((s) => s.saveProject)
  const goTo = useWorkspaceNav((s) => s.goTo)
  const currency = useSession((s) => s.info?.currency ?? 'USD')
  const catalog = useCatalog((s) => s.catalog)
  const coatingAbsorptance = useCatalog((s) => s.coatingAbsorptance)
  const loadCatalog = useCatalog((s) => s.load)
  useEffect(() => {
    loadCatalog()
  }, [loadCatalog])

  const blocked = useBlocker()
  const draft = useDraft(project, saveProject, notify.error)
  const proposals = draft.value.proposals
  const proposal = activeProposal(draft.value)
  // A proposal in two phases is edited phase by phase: phase 1 is its own proposal, phase 2 what the
  // complete proposal adds to it, and every change writes the complete one as phase 1 plus phase 2.
  const pairFirst = proposal?.phase ? proposal : proposal ? firstPhaseOf(proposals, proposal) : null
  const pairComplete = pairFirst ? (proposals.find((p) => p.id === pairFirst.phase?.of) ?? null) : null
  const pair = pairFirst && pairComplete ? { first: pairFirst, complete: pairComplete, second: secondPhase(pairFirst, pairComplete) } : null
  const [tab, setTab] = useState(activeProposal(project) ? 'proposal' : 'recommendation')
  const editingSecond = !!pair && tab === 'second'
  /** The proposal the editor and the view change: the open one, or the phase of the tab. */
  const editing = pair ? (editingSecond ? pair.second : pair.first) : proposal
  // Async edits (layout requests) must build on the newest draft, not on the render that started them.
  const latest = useRef(editing)
  latest.current = editing
  const sim = useSimulation(!blocked)

  const [recommendation, setRecommendation] = useState<Recommendation | null>(null)
  const [recommending, setRecommending] = useState(false)
  const [recommendError, setRecommendError] = useState<unknown>(null)
  const [tick, setTick] = useState(0)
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

  // Every saved proposal simulated side by side, for the options tab.
  const [comparison, setComparison] = useState<ProposalsComparison | null>(null)
  const [comparing, setComparing] = useState(false)
  const [compareError, setCompareError] = useState<unknown>(null)
  const savedProposals = useMemo(() => JSON.stringify(project.proposals.map((p) => ({ ...p, title: '', note: '', status: 'draft' }))), [project.proposals])
  const hasProposals = project.proposals.length > 0
  useEffect(() => {
    if (!ready || !hasProposals) {
      setComparison(null)
      return setComparing(false)
    }
    let current = true
    setComparing(true)
    call('proposals_compare', { projectId })
      .then((c) => {
        if (!current) return
        setComparison(c)
        setCompareError(null)
      })
      .catch((e: unknown) => {
        if (!current) return
        setComparison(null)
        setCompareError(e)
      })
      .finally(() => {
        if (current) setComparing(false)
      })
    return () => {
      current = false
    }
  }, [ready, hasProposals, projectId, signature, savedProposals, catalog])

  const preview = recommendation?.alternatives.find((a) => a.id === previewId) ?? null
  const group = Math.min(selectedGroup, Math.max(0, (editing?.groups.length ?? 1) - 1))
  // Opening a proposal in two phases shows the stage of the tab.
  const splitId = pair?.first.id
  const stageOfTab = tab === 'second' ? 'second' : tab === 'proposal' ? 'first' : null
  useEffect(() => {
    if (splitId && stageOfTab) phases?.setStage(stageOfTab)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the pair or the tab changes
  }, [splitId, stageOfTab])
  /** In two phases, each tab shows its own phase in the view. */
  const changeTab = (next: string) => {
    setTab(next)
    if (pair && (next === 'proposal' || next === 'second')) {
      phases?.setStage(next === 'second' ? 'second' : 'first')
      setSelectedGroup(0)
    }
  }

  const changeProposal = (mutate: (p: Proposal) => void) =>
    draft.change((d) => {
      const open = activeProposal(d)
      if (!pair || !open) return void (open && mutate(open))
      const first = d.proposals.find((p) => p.id === pair.first.id)
      const complete = d.proposals.find((p) => p.id === pair.complete.id)
      if (!first || !complete) return
      // Phase 2 as it stands before the change: editing phase 1 leaves it as it is.
      const second = secondPhase(first, complete)
      if (editingSecond) {
        mutate(second)
        complete.title = second.title
        complete.note = second.note
      } else mutate(first)
      Object.assign(complete, sumPhases(first, second))
    })
  /** Labour is quoted for the whole project: in two phases, both have it or none does. */
  const setLabor = (on: boolean) =>
    draft.change((d) => {
      const ids = pair ? [pair.first.id, pair.complete.id] : [activeProposal(d)?.id]
      for (const p of d.proposals) if (ids.includes(p.id)) p.includesLabor = on
    })
  /** The fans on site are the building's: in two phases, they change with the first one and stay so. */
  const setInstalledFans = (choices: FanChoice[]) =>
    draft.change((d) => {
      const ids = pair ? [pair.first.id, pair.complete.id] : [activeProposal(d)?.id]
      for (const p of d.proposals) {
        if (!ids.includes(p.id)) continue
        const others = (p.installedFans ?? []).filter((c) => !choices.some((x) => x.id === c.id))
        p.installedFans = [...others, ...choices.flatMap(({ id, useAs }) => (useAs ? [{ id, useAs }] : []))]
      }
    })
  /** Turbines of the other phase, which the one edited keeps clear of. */
  const otherPhase = (): [number, number][] => (pair ? turbinePositions(editingSecond ? pair.first : pair.second) : [])
  const titleOf = (p: Proposal) => proposalTitle(p, catalog, t('untitled', { id: p.id }), (count) => t.n('titleSupplyFans', count))

  const recommend = () => {
    if (blocked) return void notify.info(blocked.text)
    setTab('recommendation')
    // Pending edits go first: the core recommends for what is saved.
    draft.flush().then(() => setTick((n) => n + 1))
  }
  /** Puts the alternative's turbines and louvers in the open proposal (its title, note, paint and supply fans stay), or starts the first one. */
  const apply = (alternative: Alternative) => {
    draft.change((p) => {
      const open = activeProposal(p)
      if (!open) return void addProposal(p, alternative.proposal)
      open.groups = structuredClone(alternative.proposal.groups)
      open.inletLouvers = structuredClone(alternative.proposal.inletLouvers)
    })
    setPreviewId(null)
    setSelectedGroup(0)
    notify.success(t('applied'), t('appliedHint'))
  }
  const addAsOption = (alternative: Alternative) => {
    let id = ''
    draft.change((p) => void (id = addProposal(p, alternative.proposal)))
    setPreviewId(null)
    setSelectedGroup(0)
    notify.success(t('addedAsOption', { id }))
  }
  const duplicate = (id: string) =>
    draft.change((p) => {
      const source = p.proposals.find((x) => x.id === id)
      const openId = p.activeProposalId
      if (!source) return
      addProposal(p, { ...source, title: source.title.trim() ? t('copyTitle', { title: source.title.trim() }) : '' })
      // Duplicating from the list does not change which one is open.
      p.activeProposalId = openId
    })
  // Two phases: the core picks phase 1's units from the complete proposal; the complete one stays as phase 2.
  const [splitting, setSplitting] = useState<Proposal | null>(null)
  const split = (id: string) => setSplitting(draft.value.proposals.find((p) => p.id === id) ?? null)
  const createPhase = async (share: number, focus: PhaseFocus) => {
    const full = splitting
    if (!full) return
    const phase = await attempt(() => call('proposal_first_phase', { projectId, proposal: full, share, focus }))
    if (!phase) return
    let id = ''
    draft.change((p) => void (id = addProposal(p, phase)))
    setSplitting(null)
    setSelectedGroup(0)
    setTab('proposal')
    notify.success(t('phaseCreated', { id, of: full.id }))
  }
  /** Takes phase 1's equipment again from its complete proposal as it stands now. */
  const redoPhase = () =>
    attempt(async () => {
      const open = latest.current
      const full = open?.phase ? draft.value.proposals.find((p) => p.id === open.phase?.of) : null
      if (!open?.phase || !full) return
      const phase = await call('proposal_first_phase', { projectId, proposal: full, share: open.phase.share, focus: open.phase.focus })
      changeProposal((p) => {
        p.groups = phase.groups
        p.inletLouvers = phase.inletLouvers
        p.supplyFans = phase.supplyFans
        p.roofCoating = phase.roofCoating
        p.phase = phase.phase
      })
      setSelectedGroup(0)
      notify.success(t('phaseRedone', { of: full.id }))
    })
  // A proposal in two phases: the view shows phase 1, what phase 2 adds, or both together.
  const phases = usePhaseStages(proposals, proposal)
  // Units of phase 1 placed where the complete proposal has none are written into it, so the
  // simulation, the report and the shared view show both phases as the Complete stage does.
  const joinPhases = () =>
    attempt(async () => {
      const open = latest.current
      const firstId = open?.phase ? open.id : proposals.find((p) => p.phase?.of === open?.id)?.id
      const first = draft.value.proposals.find((p) => p.id === firstId)
      const full = first?.phase ? draft.value.proposals.find((p) => p.id === first.phase?.of) : null
      if (!first || !full) return
      const { complete } = await call('proposal_second_phase', { first, complete: full })
      draft.change((d) => {
        const target = d.proposals.find((p) => p.id === full.id)
        if (!target) return
        target.groups = complete.groups
        target.inletLouvers = complete.inletLouvers
        target.supplyFans = complete.supplyFans
        target.roofCoating = complete.roofCoating
      })
      notify.success(t('phaseJoined', { of: full.id }))
    })
  const joinButton = phases && phases.strayUnits > 0 && (
    <Tip label={t('phaseJoinHint')}>
      <Button size="sm" className="mt-2" onClick={() => void joinPhases()} data-testid="phase-join">
        <LayersIcon data-icon="inline-start" />
        {t('phaseJoin', { of: proposal?.phase?.of ?? proposal?.id ?? '' })}
      </Button>
    </Tip>
  )
  const open = (id: string) => {
    draft.change((p) => void (p.activeProposalId = id))
    setSelectedGroup(0)
    setPreviewId(null)
  }
  const setFinal = (id: string, final: boolean) => {
    const target = draft.value.proposals.find((p) => p.id === id)
    draft.change((p) => setFinalProposal(p, id, final))
    if (final && target) notify.success(t('markedFinal', { title: titleOf(target) }))
  }
  const remove = async (id: string) => {
    if (!(await confirm({ title: t('removeTitle'), description: t('removeText'), confirmLabel: t('removeConfirm'), destructive: true }))) return
    draft.change((p) => removeProposal(p, id))
    setSelectedGroup(0)
    if (draft.value.proposals.length <= 1) setTab('recommendation')
  }
  /** A proposal with only the thermal paint: it lowers the heat of the roof without adding turbines. */
  const startPaint = () => {
    const coating = catalog?.coatings.find((c) => c.active)
    if (!coating) return void notify.warning(t('noCoatings'))
    draft.change((p) => void addProposal(p, { roofCoating: { coatingId: coating.id, coverage: 1 } }))
    setTab('proposal')
  }

  // A layout made by hand is kept when the quantity or the model changes, unless the advisor turns it off.
  const [keepManual, setKeepManual] = useState(() => localStorage.getItem(KEEP_MANUAL_KEY) !== 'off')
  const changeKeepManual = (keep: boolean) => {
    localStorage.setItem(KEEP_MANUAL_KEY, keep ? 'on' : 'off')
    setKeepManual(keep)
  }
  /** What the hand-made layout being edited belongs to: its own marks and removed units go with it. */
  const layoutKey = `${editing?.id}|${editing?.groups.length ?? 0}`
  // Units just added, ringed on the plan until they are dragged to their place.
  const [fresh, setFresh] = useState<{ key: string; units: PlanUnit[] }>({ key: '', units: [] })
  const freshUnits = fresh.key === layoutKey ? fresh.units : []
  // Units a lower quantity took out, to put them back where they were if it goes up again (typing "40" over "38" passes by "4").
  const removed = useRef<{ key: string; units: [number, number][] }>({ key: '', units: [] })

  /** Units of every other group and of the other phase: what the ones added to `index` keep clear of. */
  const otherUnits = (index: number): [number, number][] => [...otherPhase(), ...(latest.current?.groups ?? []).flatMap((g, i) => (i === index ? [] : g.positions))]

  // Each layout request supersedes the one before it (typing "12" asks for 1, then for 12).
  const layoutRequest = useRef(0)
  /**
   * Changes the quantity or the model of a hand-made group without moving its units: fewer drops the last
   * ones, more puts back those dropped before and places the rest in free spots.
   */
  const resize = async (index: number, base: TurbineGroup, changes: Partial<TurbineGroup>) => {
    if (!model) return
    const request = ++layoutRequest.current
    const key = `${layoutKey}|${index}`
    const stash = removed.current.key === key ? removed.current.units : []
    const quantity = changes.quantity ?? base.positions.length
    const kept = base.positions.slice(0, quantity)
    const cut = base.positions.slice(quantity)
    const free = stash.filter((s) => kept.every((k) => Math.hypot(k[0] - s[0], k[1] - s[1]) >= SAME_SPOT_M))
    const back = free.slice(0, quantity - kept.length)
    const missing = quantity - kept.length - back.length
    const throatCm = throatOf(catalog, changes.modelId ?? base.modelId)
    const added = missing > 0 ? await call('turbines_layout', { model, quantity: missing, throatCm, avoid: [...otherUnits(index), ...kept, ...back] }) : []
    if (request !== layoutRequest.current) return
    removed.current = { key, units: [...cut, ...free.slice(back.length)] }
    const positions = [...kept, ...back, ...added]
    changeProposal((p) => {
      if (p.groups[index]) Object.assign(p.groups[index], changes, { quantity: positions.length, positions })
    })
    const firstAdded = positions.length - added.length
    setFresh({ key: layoutKey, units: [...freshUnits.filter((u) => u.group !== index || u.index < quantity), ...added.map((_, i) => ({ group: index, index: firstAdded + i }))] })
  }
  /**
   * Applies model, quantity or strategy changes and asks the core for new positions. A layout made by hand
   * stays when only the quantity or the model changes; any other way of losing it is asked first.
   * Returns whether the units were laid out again.
   */
  const redistribute = async (index: number, changes: Partial<TurbineGroup> = {}): Promise<boolean> => {
    const base = latest.current?.groups[index]
    if (!base || !model) return false
    if (keepManual && base.strategy === 'manual') {
      if (!changes.strategy && (changes.quantity !== undefined || changes.modelId !== undefined)) {
        await resize(index, base, changes)
        return false
      }
      if (!(await confirm({ title: t('discardManualTitle'), description: t('discardManualText'), confirmLabel: t('redistribute'), destructive: true }))) return false
    }
    const next = { ...base, ...changes }
    // A hand-made layout cannot be recomputed: fall back to the default strategy.
    const strategy: LayoutStrategy = next.strategy === 'manual' ? 'ridge' : next.strategy
    const request = ++layoutRequest.current
    const positions = await call('turbines_layout', { model, quantity: next.quantity, throatCm: throatOf(catalog, next.modelId), strategy, avoid: otherPhase() })
    if (request !== layoutRequest.current) return false
    changeProposal((p) => {
      if (p.groups[index]) Object.assign(p.groups[index], changes, { strategy, positions })
    })
    removed.current = { key: '', units: [] }
    setFresh({ key: '', units: [] })
    return true
  }
  /** One turbine, or the ones picked together, set down somewhere else on the plan. */
  const move = (moves: PlanMove[]) => {
    changeProposal((p) => {
      for (const { group: groupIndex, index, position } of moves) {
        const g = p.groups[groupIndex]
        if (!g?.positions[index]) continue
        g.strategy = 'manual'
        g.positions[index] = position
      }
    })
    if (freshUnits.length > 0) setFresh({ key: layoutKey, units: freshUnits.filter((u) => !hasUnit(moves, u)) })
  }
  const adding = useRef(false)
  /** One turbine more in the group, in a free spot: the others stay where they are and it is dragged from there. */
  const addUnit = (index: number) => {
    const base = latest.current?.groups[index]
    if (!base) return void addGroup()
    if (!model || adding.current || base.positions.length >= MAX_TURBINES) return
    adding.current = true
    void attempt(async () => {
      const [spot] = await call('turbines_layout', { model, quantity: 1, throatCm: throatOf(catalog, base.modelId), avoid: [...otherUnits(index), ...base.positions] })
      if (!spot) return
      changeProposal((p) => {
        const g = p.groups[index]
        if (!g) return
        g.strategy = 'manual'
        g.positions.push(spot)
        g.quantity = g.positions.length
      })
      setFresh({ key: layoutKey, units: [...freshUnits, { group: index, index: base.positions.length }] })
      setSelectedGroup(index)
      setView('plan')
    }).finally(() => (adding.current = false))
  }
  const addGroup = () =>
    attempt(async () => {
      const fresh = newGroup(latest.current, catalog)
      if (!fresh || !model) return void notify.warning(t('noActiveModels'))
      fresh.positions = await call('turbines_layout', { model, quantity: fresh.quantity, throatCm: throatOf(catalog, fresh.modelId), strategy: fresh.strategy, avoid: otherPhase() })
      if (pair) {
        changeProposal((p) => void p.groups.push(fresh))
        setSelectedGroup(latest.current?.groups.length ?? 0)
        return
      }
      draft.change((p) => {
        const open = activeProposal(p)
        if (open) open.groups.push(fresh)
        else addProposal(p, { groups: [fresh] })
      })
      setSelectedGroup(latest.current?.groups.length ?? 0)
      setTab('proposal')
    })
  const addLouver = () =>
    changeProposal((p) => {
      const louver = model && newLouver(model, p)
      if (louver) p.inletLouvers.push(louver)
    })
  /** A supply fan dropped somewhere else on its facade. */
  const moveFan = (id: string, spot: WallSpot) =>
    changeProposal((p) => {
      const fan = p.supplyFans.find((x) => x.id === id)
      if (!fan) return
      fan.positionM = spot.positionM
      fan.heightM = spot.heightM
    })
  /** Louvers and fans the air balance asks for: added to what the proposal has, which stays where it is. */
  const addForAir = ({ louvers = [], fans = [] }: { louvers?: Opening[]; fans?: SupplyFan[] }) => {
    changeProposal((p) => {
      p.inletLouvers.push(...structuredClone(louvers))
      p.supplyFans.push(...structuredClone(fans))
    })
    notify.success(ta('added'))
  }
  const addSupplyFan = () =>
    changeProposal((p) => {
      const fan = model && newSupplyFan(model, p)
      if (fan) p.supplyFans.push(fan)
    })
  /** Asks the core how many fans of `fan` bring the open proposal to the target, and puts them in it. */
  const compensate = (fan: FanSpec) =>
    attempt(async () => {
      const open = latest.current
      if (!open) return undefined
      const sizing = await call('supply_fans_size', { projectId, proposal: open, fan })
      if (sizing.quantity > 0) changeProposal((p) => void (p.supplyFans = sizing.fans))
      return sizing
    })
  /** An empty proposal: to fill by hand, or with supply fans alone where the roof cannot take turbines. */
  const startEmpty = () => {
    draft.change((p) => void addProposal(p, {}))
    setSelectedGroup(0)
    setTab('proposal')
  }
  const redistributeSelected = () => {
    if (preview || !latest.current?.groups[group]) return void notify.info(t('redistributeNeedsProposal'))
    void attempt(async () => {
      if (await redistribute(group)) notify.success(t('redistributed'))
    })
  }

  // Shortcuts call the latest handlers without re-registering on every render.
  const live = useRef({ recommend, redistributeSelected })
  live.current = { recommend, redistributeSelected }
  useShortcuts(
    [
      { id: 'proposal-recommend', keys: 'mod+enter', group: 'project', label: t('recommend'), run: () => live.current.recommend() },
      { id: 'proposal-redistribute', keys: 'r', group: 'project', label: t('scRedistribute'), run: () => live.current.redistributeSelected() },
      { id: 'proposal-view', keys: 'v', group: 'project', label: t('scToggleView'), run: () => setView((v) => (v === '3d' ? 'plan' : v === 'plan' ? 'facade' : '3d')) },
    ],
    [t],
  )

  // The air of the phase being edited; phase 2 counts phase 1 too, as it works with it in.
  const design = draft.value.scenarios.find((s) => s.isDesign) ?? draft.value.scenarios[0] ?? null
  const airRevision = useMemo(() => `${signature}|${JSON.stringify(catalog)}`, [signature, catalog])
  const air = useAirBalance(projectId, { proposal: editingSecond && pair ? (phases?.options.find((o) => o.value === 'complete')?.proposal ?? null) : editing }, !blocked && !!editing, airRevision)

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
      fresh={freshUnits}
      onMoveFan={moveFan}
      onApply={apply}
      onStopPreview={() => setPreviewId(null)}
      phases={phases}
      projectId={projectId}
      scenario={design}
      canSimulate={!blocked}
      targetAch={draft.value.parameters.targetAch}
      revision={airRevision}
    />
  ) : (
    <div className="flex h-full items-center justify-center p-6">
      <EmptyState icon={FanIcon} title={blocked?.text ?? ''} description={blocked?.hint}>
        <Button onClick={() => goTo('model')}>{blocked?.action}</Button>
      </EmptyState>
    </div>
  )

  const editorFor = (target: Proposal | null, phaseKey: string) => (
    <>
        {target && model ? (
          <ProposalEditor
            // One editor per proposal: which sections start open depends on what each one holds.
            key={`${target.id}-${phaseKey}`}
            proposal={target}
            withLabor={(pair?.complete ?? target).includesLabor}
            onLabor={setLabor}
            onInstalledFans={setInstalledFans}
            model={model}
            catalog={catalog}
            coatingAbsorptance={coatingAbsorptance}
            currency={currency}
            scenarios={draft.value.scenarios}
            targetAch={draft.value.parameters.targetAch}
            simulation={sim.simulation}
            simulating={sim.running || draft.state !== 'saved'}
            selectedGroup={group}
            onSelectGroup={setSelectedGroup}
            onChange={changeProposal}
            onRedistribute={(index, changes) => void attempt(() => redistribute(index, changes))}
            onAddUnit={addUnit}
            keepManual={keepManual}
            onKeepManual={changeKeepManual}
            onAddGroup={addGroup}
            onAddLouver={addLouver}
            onAddSupplyFan={addSupplyFan}
            onCompensate={compensate}
            air={blocked ? null : { ...air, scenario: design, bothPhases: editingSecond, onAddLouvers: (louvers) => addForAir({ louvers }), onAddFans: (fans) => addForAir({ fans }), onChangeInstalled: (changes) => { setInstalledFans(changes); notify.success(ta('installedDone')) } }}
            onOpenPlan={() => setView('plan')}
            onOpenOptions={() => changeTab('options')}
          />
        ) : (
          <EmptyState icon={FanIcon} title={t('noProposalTitle')} description={t('noProposalText')}>
            <Button onClick={() => setTab('recommendation')}>{t('seeRecommendation')}</Button>
            <Button variant="outline" disabled={!model} data-testid="proposal-start-manual" onClick={addGroup}>
              {t('startManual')}
            </Button>
            <Button variant="outline" disabled={!model} data-testid="proposal-start-paint" onClick={startPaint}>
              {t('startPaint')}
            </Button>
            <Button variant="outline" disabled={!model} data-testid="proposal-start-supply" onClick={startEmpty}>
              {t('startSupply')}
            </Button>
          </EmptyState>
        )}
    </>
  )

  const inspector = (
    <Tabs value={pair || tab !== 'second' ? tab : 'proposal'} onValueChange={changeTab} className="h-full min-h-0 gap-0">
      <div className="flex shrink-0 flex-col gap-2.5 border-b px-4 py-3">
        <p className="text-xs leading-snug text-muted-foreground">
          {recommendation
            ? t('summary', { target: f.num(recommendation.targetAch, 1), volume: f.volume(recommendation.volumeM3), flow: f.flow(recommendation.requiredFlowM3h) })
            : t('summaryEmpty')}
        </p>
        {proposals.length > 0 && (
          <div className="flex items-center gap-2">
            <SelectField
              className="min-w-0 flex-1"
              aria-label={t('pickerLabel')}
              value={proposal?.id ?? null}
              options={proposals.map((p) => ({ value: p.id, label: t(p.status === 'final' ? 'pickerOptionFinal' : 'pickerOption', { id: p.id, title: p.phase ? `${t('phaseFirst', { share: Math.round(p.phase.share * 100), of: p.phase.of })} · ${titleOf(p)}` : titleOf(p) }) }))}
              onChange={open}
              data-testid="proposal-picker"
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" data-testid="proposal-new">
                  <PlusIcon data-icon="inline-start" />
                  {t('newProposal')}
                  <ChevronDownIcon data-icon="inline-end" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem onSelect={startEmpty} data-testid="proposal-new-blank">{t('newBlank')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={startPaint}>{t('startPaint')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={startEmpty} data-testid="proposal-new-supply">{t('startSupply')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <TabsList className="flex-1">
            <TabsTrigger value="recommendation">{t('tabRecommendation')}</TabsTrigger>
            {pair ? (
              <>
                <TabsTrigger value="proposal" data-testid="proposal-tab-first">
                  {t('tabPhase1')}
                </TabsTrigger>
                <TabsTrigger value="second" data-testid="proposal-tab-second">
                  {t('tabPhase2')}
                </TabsTrigger>
              </>
            ) : (
              <TabsTrigger value="proposal">{t('tabProposal')}</TabsTrigger>
            )}
            <TabsTrigger value="options" data-testid="proposal-tab-options">
              {t('tabOptions')}
              {proposals.length > (pair ? 2 : 1) && <span className="text-xs text-muted-foreground tabular-nums">{proposals.length}</span>}
            </TabsTrigger>
          </TabsList>
          <Tip label={blocked?.text ?? (pair ? `${t('recommend')}: ${t('recommendHint')}` : t('recommendHint'))} keys={blocked ? undefined : 'mod+enter'}>
            <span className="inline-flex">
              {/* The two phases take the room of its text. */}
              <Button size={pair ? 'icon' : 'default'} data-testid="proposal-recommend" aria-label={t('recommend')} disabled={!!blocked || recommending} onClick={recommend}>
                {recommending ? <Spinner /> : <SparklesIcon />}
                {!pair && t('recommend')}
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
              onAddAsOption={proposal ? addAsOption : null}
            />
          )}
        </InspectorBody>
      </TabsContent>
      <TabsContent value="options" className="flex min-h-0 flex-col">
        <InspectorBody>
          {model && (
            <ProposalOptions
              proposals={proposals}
              activeId={proposal?.id ?? null}
              model={model}
              catalog={catalog}
              currency={currency}
              comparison={comparison}
              loading={comparing || draft.state !== 'saved'}
              error={compareError}
              onOpen={(id) => {
                open(id)
                setTab('proposal')
              }}
              onFinal={setFinal}
              onDuplicate={duplicate}
              onSplit={split}
              onRemove={(id) => void remove(id)}
            />
          )}
        </InspectorBody>
      </TabsContent>
      <TabsContent value="proposal" className="flex min-h-0 flex-col">
        <InspectorBody>
          {pair && (
            <Notice className="mb-3" title={t('phaseFirst', { share: Math.round((pair.first.phase?.share ?? 0) * 100), of: pair.complete.id })}>
              <p>{t('phaseNotice', { of: pair.complete.id, share: Math.round((pair.first.phase?.share ?? 0) * 100), focus: t(pair.first.phase?.focus === 'heat_sources' ? 'phaseNoticeHeat' : pair.first.phase?.focus === 'half' ? 'phaseNoticeHalf' : 'phaseNoticeSpread') })}</p>
              {phases && phases.strayUnits > 0 && <p className="mt-1.5 font-medium text-foreground">{t.n('phaseStray', phases.strayUnits, { of: pair.complete.id })}</p>}
              <div className="flex flex-wrap gap-2">
                {joinButton}
                <Tip label={t('phaseRedoHint', { of: pair.complete.id })}>
                  <Button size="sm" variant="outline" className="mt-2" onClick={() => void redoPhase()} data-testid="phase-redo">
                    <RefreshCwIcon data-icon="inline-start" />
                    {t('phaseRedo', { of: pair.complete.id })}
                  </Button>
                </Tip>
              </div>
            </Notice>
          )}
          {editorFor(editing, 'first')}
        </InspectorBody>
      </TabsContent>
      {pair && (
        <TabsContent value="second" className="flex min-h-0 flex-col">
          <InspectorBody>
            <Notice className="mb-3" title={t('phaseSecondTitle', { of: pair.complete.id })}>
              <p>{t('phaseSecondNotice', { of: pair.complete.id, first: pair.first.id })}</p>
            </Notice>
            {editorFor(editing, 'second')}
          </InspectorBody>
        </TabsContent>
      )}
    </Tabs>
  )

  return (
    <div className="h-full" data-testid="proposal-step">
      <StepSplit viewport={viewport} inspector={inspector} inspectorLabel={t('inspectorLabel')} />
      {model && <PhaseDialog key={splitting?.id ?? 'closed'} proposal={splitting} title={splitting ? titleOf(splitting) : ''} model={model} onClose={() => setSplitting(null)} onCreate={createPhase} />}
    </div>
  )
}
