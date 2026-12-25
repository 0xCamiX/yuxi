// Viewport of the proposal step: the building in 3D with the turbines, or the
// roof plan where they are dragged. While an alternative is previewed, it is
// drawn instead of the proposal in use and cannot be edited.

import { useMemo, useState } from 'react'
import { cn } from 'cn'
import { WindIcon, XIcon } from 'lucide-react'
import { IconButton, Spinner } from '@yuxi/ui/components/fields'
import { Button } from '@yuxi/ui/components/ui/button'
import { BELOW_TOP_BAR, Glass, ViewportOverlay } from '@yuxi/ui/components/viewport'
import { FacadePlan } from '@yuxi/ui/features/proposal/FacadePlan'
import { stillPicked, type PickedUnit, type PlanMove, type PlanUnit } from '@yuxi/ui/features/proposal/plan-selection'
import { RoofPlan } from '@yuxi/ui/features/proposal/RoofPlan'
import { Viewer3D } from '@yuxi/ui/features/viewer3d/Viewer3D'
import { useT } from '@yuxi/ui/i18n'
import { rowAxis, spacingOf } from '@yuxi/ui/lib/align'
import { fanWall, isOnRoof, WALLS } from '@yuxi/ui/lib/geometry'
import { installedFanUnits, installedFanUse } from '@yuxi/ui/lib/installed-fans'
import type { Alternative, BuildingModel, Catalog, ExistingVentilation, Proposal, Scenario, WallId, WallSpot } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { AirCard } from '@/features/air/AirCard'
import { useAirBalance } from '@/features/air/useAirBalance'
import { Segmented } from '@/features/simulation/Segmented'
import { useStageField, type PhaseStages } from './stages'

export type ProposalView = '3d' | 'plan' | 'facade'

const AIR_KEY = 'yuxi.proposal.air'

const STAGE_TEXT = {
  first: ['stageFirst', 'stageFirstHint'],
  second: ['stageSecond', 'stageSecondHint'],
  complete: ['stageComplete', 'stageCompleteHint'],
} as const

/** The wall to show first: the first one with a fan, else the first that is not a party wall. */
function firstWall(model: BuildingModel, proposal: Proposal | null): WallId {
  const withFan = (id: WallId) => (proposal?.supplyFans ?? []).some((x) => x.wall === id) || model.existingVentilation.some((v) => fanWall(v) === id)
  return WALLS.find(withFan) ?? WALLS.find((id) => !model.walls[id].partyWall) ?? 'A'
}

export function ProposalViewport({ model, catalog, proposal, preview, view, onView, selectedGroup, onSelectGroup, onMove, fresh, onMoveFan, onApply, onStopPreview, phases, projectId, scenario, canSimulate, targetAch, revision }: {
  model: BuildingModel
  catalog: Catalog | null
  /** Proposal in use (the draft being edited). */
  proposal: Proposal | null
  /** Alternative shown instead of the proposal, read-only. */
  preview: Alternative | null
  view: ProposalView
  onView: (view: ProposalView) => void
  selectedGroup: number
  onSelectGroup: (group: number) => void
  onMove: (moves: PlanMove[]) => void
  /** Turbines just added, still to be dragged to their place. */
  fresh: PlanUnit[]
  /** Moves a supply fan of the proposal on its wall. */
  onMoveFan: (id: string, spot: WallSpot) => void
  onApply: (alternative: Alternative) => void
  onStopPreview: () => void
  /** Phase 1, phase 2 and complete, when the open proposal is split in two phases. */
  phases: PhaseStages | null
  projectId: string
  /** Scenario whose air the 3D view animates: the design one. */
  scenario: Scenario | null
  /** False while the model or the scenarios keep the engine from running. */
  canSimulate: boolean
  targetAch: number
  /** Changes with what the air depends on besides the proposal. */
  revision: string
}) {
  const t = useT('proposal')
  const te = useT('enums')
  const f = useUnits()
  const staged = !preview ? phases?.options.find((s) => s.value === phases.stage) : undefined
  const shown = preview ? preview.proposal : staged ? staged.proposal : proposal
  // How far apart the turbines are, noted under the plan and over the 3D view.
  const spacingNote = useMemo(() => {
    const spacing = spacingOf(shown?.groups.flatMap((g) => g.positions) ?? [], rowAxis(model))
    if (spacing.closest === null) return null
    const range = ([a, b]: [number, number]) => (Math.abs(b - a) < 0.05 ? f.length(a, 1) : `${f.length(a, 1)} – ${f.length(b, 1)}`)
    return [
      spacing.inRow && t('spacingInRow', { value: range(spacing.inRow) }),
      spacing.betweenRows && t('spacingBetweenRows', { value: range(spacing.betweenRows) }),
      t('spacingClosest', { value: f.length(spacing.closest, 2) }),
    ]
      .filter(Boolean)
      .join(' · ')
  }, [shown, model, f, t])
  // The air the shown proposal moves, animated over the 3D view.
  const [air, setAir] = useState(() => localStorage.getItem(AIR_KEY) !== 'off')
  const toggleAir = () => {
    localStorage.setItem(AIR_KEY, air ? 'off' : 'on')
    setAir(!air)
  }
  const flow = useStageField(projectId, scenario?.id, shown, air && canSimulate && view === '3d')
  const spin = flow.result ? { windMs: flow.result.assumptions.turbineWindMs, fraction: flow.result.assumptions.spinFraction } : null
  // Phase 2 works with phase 1 in: its air is that of both.
  const second = staged?.value === 'second'
  const airOf = second ? (phases?.options.find((s) => s.value === 'complete')?.proposal ?? null) : shown
  const renewal = useAirBalance(projectId, { proposal: airOf }, canSimulate && view === '3d', revision)
  // Only the open proposal is edited; the other stages are drawn read-only.
  const readOnly = !!preview || (!!staged && !staged.editable)
  // Turbines picked on the plan to move together; a layout that changes lets go of them.
  const [picks, setPicks] = useState<PickedUnit[]>([])
  const picked = readOnly || !shown ? [] : stillPicked(picks, shown)
  const [wall, setWall] = useState<WallId>(() => firstWall(model, proposal))
  const unitsOfExisting = (which: (v: ExistingVentilation) => boolean) => model.existingVentilation.filter(which).reduce((sum, v) => sum + v.quantity, 0)
  const unplaced = unitsOfExisting((v) => (v.kind === 'supply_fan' || (v.kind === 'exhaust_fan' && !v.onRoof)) && !v.wall)
  const hasExhaustInWalls = model.existingVentilation.some((v) => v.kind === 'exhaust_fan' && fanWall(v) && installedFanUse(v, shown?.installedFans) !== 'blows_in')
  const onSite = installedFanUnits(model, shown?.installedFans)
  const hasPlacedOnRoof = model.existingVentilation.some((v) => isOnRoof(v) && (v.roofSpots?.length ?? 0) > 0)
  const fansOn = (id: WallId) =>
    (shown?.supplyFans ?? []).filter((x) => x.wall === id).length + unitsOfExisting((v) => fanWall(v) === id)

  return (
    <>
      {view === '3d' || !shown ? (
        <Viewer3D model={model} proposal={shown} catalog={catalog} field={flow.field} scenario={flow.field ? scenario : null} spin={spin} />
      ) : view === 'facade' ? (
        <div className={cn('flex size-full flex-col items-center justify-center gap-3 px-10 pb-6', BELOW_TOP_BAR)} data-testid="proposal-facade">
          <Glass>
            <Segmented
              label={t('facadeWallLabel')}
              value={wall}
              onChange={setWall}
              options={WALLS.map((id) => {
                const count = fansOn(id)
                return { value: id, label: count > 0 ? `${id} · ${count}` : id, hint: te.dyn(`wall.${id}`), testId: `facade-wall-${id}` }
              })}
            />
          </Glass>
          <div className="relative min-h-0 w-full flex-1">
            <FacadePlan className="absolute inset-0" model={model} wall={wall} proposed={shown.supplyFans ?? []} louvers={shown.inletLouvers} changes={shown.installedFans} onMoveProposed={readOnly ? undefined : onMoveFan} />
          </div>
          <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <li className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full border border-dashed border-muted-foreground bg-muted-foreground/45" />
              {t('legendExistingFan')}
            </li>
            {onSite.reversed > 0 && (
              <li className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full border-2 border-primary bg-muted-foreground/45" />
                {t('legendReversed')}
              </li>
            )}
            {onSite.suspended > 0 && (
              <li className="flex items-center gap-1.5">
                <XIcon className="size-3 text-destructive" strokeWidth={3} aria-hidden />
                {t('legendSuspended')}
              </li>
            )}
            {hasExhaustInWalls && (
              <li className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full border border-dashed border-muted-foreground bg-background" />
                {t('legendExistingExhaust')}
              </li>
            )}
            <li className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-primary" />
              {readOnly ? t('legendProposedFan') : t('legendProposedFanDrag')}
            </li>
            <li className="flex items-center gap-1.5">
              <span className="h-2 w-3 rounded-xs bg-muted ring-1 ring-muted-foreground/70" />
              {t('legendOpening')}
            </li>
          </ul>
          {unplaced > 0 && <p className="text-xs text-warning-foreground">{t.n('facadeUnplaced', unplaced)}</p>}
        </div>
      ) : (
        <div className={cn('flex size-full flex-col items-center justify-center gap-3 px-10 pb-6', BELOW_TOP_BAR)} data-testid="proposal-plan">
          <div className="relative min-h-0 w-full flex-1">
            <RoofPlan className="absolute inset-0" model={model} proposal={shown} selectedGroup={readOnly ? null : selectedGroup} onSelectGroup={readOnly ? undefined : onSelectGroup} onMove={readOnly ? undefined : onMove} picked={picked} onPick={readOnly ? undefined : setPicks} fresh={readOnly ? undefined : fresh} />
          </div>
          <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <li className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-primary" />
              {readOnly ? t('legendTurbine') : t('legendTurbineDrag')}
            </li>
            {!readOnly && fresh.length > 0 && (
              <li className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-primary ring-2 ring-warning" />
                {t('legendTurbineFresh')}
              </li>
            )}
            {hasPlacedOnRoof && (
              <li className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full border border-dashed border-muted-foreground bg-muted-foreground/30" />
                {t('legendExistingExhaust')}
              </li>
            )}
            <li className="flex items-center gap-1.5">
              <span className="h-1 w-3.5 rounded-full bg-foreground/75" />
              {t('legendInlet')}
            </li>
            <li className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-xs bg-warning/85" />
              {t('legendHeat')}
            </li>
            <li className="tabular-nums">{t('legendSize', { length: f.length(model.envelope.lengthM, 1), width: f.length(model.envelope.widthM, 1) })}</li>
          </ul>
          {!readOnly && shown.groups.some((g) => g.positions.length > 1) && (
            <div className="flex min-h-6 flex-wrap items-center justify-center gap-x-2 text-center text-xs" role="status" data-testid="plan-picked" data-count={picked.length}>
              {picked.length === 0 ? (
                <span className="text-muted-foreground">{t('planPickHint')}</span>
              ) : (
                <>
                  <span className="font-medium">{t.n('planPicked', picked.length)}</span>
                  <Button size="xs" variant="outline" onClick={() => setPicks([])} data-testid="plan-picked-clear">
                    {t('planPickClear')}
                  </Button>
                </>
              )}
            </div>
          )}
          {spacingNote && (
            <p className="text-center text-xs text-muted-foreground tabular-nums" data-testid="plan-spacing">
              {spacingNote}
            </p>
          )}
        </div>
      )}
      {view === '3d' && <AirCard balance={renewal.balance} stale={renewal.stale} volumeM3={null} targetAch={targetAch} scenario={scenario} bothPhases={second} />}
      <ViewportOverlay corner="top-right">
        <Glass>
          <Segmented
            label={t('viewLabel')}
            value={view}
            onChange={onView}
            options={[
              { value: '3d', label: t('view3d'), hint: t('view3dHint'), keys: 'v', testId: 'proposal-view-3d' },
              { value: 'plan', label: t('viewPlan'), hint: shown ? t('viewPlanHint') : t('viewPlanEmpty'), keys: 'v', disabled: !shown, testId: 'proposal-view-plan' },
              { value: 'facade', label: t('viewFacade'), hint: shown ? t('viewFacadeHint') : t('viewPlanEmpty'), keys: 'v', disabled: !shown, testId: 'proposal-view-facade' },
            ]}
          />
        </Glass>
        {phases && !preview && (
          <Glass>
            <Segmented
              label={t('stageLabel')}
              value={phases.stage}
              onChange={phases.setStage}
              options={phases.options.map((s) => ({ value: s.value, label: t(STAGE_TEXT[s.value][0]), hint: t(STAGE_TEXT[s.value][1]), disabled: !s.proposal, testId: `proposal-stage-${s.value}` }))}
            />
          </Glass>
        )}
        {preview && (
          <Glass className="gap-2 py-1 pr-1 pl-2.5">
            <span>{t('previewing', { count: preview.quantity, model: preview.modelName })}</span>
            <Button size="xs" onClick={() => onApply(preview)}>
              {t('useThis')}
            </Button>
            <Button size="xs" variant="ghost" onClick={onStopPreview}>
              {t('previewStop')}
            </Button>
          </Glass>
        )}
        {view === '3d' && canSimulate && shown && (
          <Glass className="gap-1 py-1 pr-2 pl-1">
            <IconButton icon={WindIcon} label={air ? t('airHide') : t('airShow')} side="bottom" variant={air ? 'secondary' : 'ghost'} aria-pressed={air} onClick={toggleAir} data-testid="proposal-air" />
            {air && flow.loading ? <Spinner className="size-3.5" /> : null}
            {air && flow.result && <span className="text-muted-foreground tabular-nums">{t('airFigures', { ach: f.num(flow.result.ach, 1), indoor: f.temp(flow.result.indoorTempC) })}</span>}
          </Glass>
        )}
        {view === '3d' && spacingNote && (
          <Glass className="px-2.5 py-1">
            <span className="text-muted-foreground tabular-nums" data-testid="viewer-spacing">
              {spacingNote}
            </span>
          </Glass>
        )}
      </ViewportOverlay>
    </>
  )
}
