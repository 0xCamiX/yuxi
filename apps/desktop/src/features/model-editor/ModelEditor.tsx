// The building-model editor: the 3D view beside an inspector with one tab per
// part of the model. Every edit shows at once in 3D, validates against the
// core, auto-saves as a new version and can be undone.

import { useEffect, useMemo, useRef, useState } from 'react'
import { Redo2Icon, Undo2Icon, WandSparklesIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { IconButton, Notice, Pill, Tip } from '@yuxi/ui/components/fields'
import { Glass, ViewportOverlay } from '@yuxi/ui/components/viewport'
import { Viewer3D } from '@yuxi/ui/features/viewer3d/Viewer3D'
import { pressedOnArrowControl, unlessInTransientUi } from '@yuxi/ui/features/viewer3d/keyboard'
import { WARNING_CSS } from '@yuxi/ui/features/viewer3d/scene/colors'
import { useT } from '@yuxi/ui/i18n'
import { formatKeys, isMac } from '@yuxi/ui/lib/keys'
import type { BuildingModel, OpeningKind, ProjectBundle } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { AirCard } from '@/features/air/AirCard'
import { useAirBalance } from '@/features/air/useAirBalance'
import { StepSplit } from '@/features/workspace/layout'
import { notify } from '@/lib/notify'
import { useShortcuts, type Shortcut } from '@/lib/shortcuts'
import { useSession } from '@/stores/session'
import { pendingTasks } from './assistant/tasks'
import { InspectorTabs, type TabId } from './InspectorTabs'
import { MissingDataAssistant } from './MissingDataAssistant'
import { clampPosition, createOpening, duplicateOpening, isUncertain, setMeasure } from './openings'
import { useModelDraft } from './useModelDraft'

const NUDGE_M = 0.1
const NUDGE_BIG_M = 0.5

export function ModelEditor({ bundle, saved }: { bundle: ProjectBundle; saved: NonNullable<ProjectBundle['model']> }) {
  const t = useT('model')
  const te = useT('enums')
  const f = useUnits()
  const threshold = useSession((s) => s.lists?.confidenceThreshold) ?? 0.6
  const projectId = bundle.project.id
  const draft = useModelDraft(projectId, saved.model, saved.findings)
  const { model, edit, findings } = draft
  const [tab, setTab] = useState<TabId>('envelope')
  const [selection, setSelection] = useState<string | null>(null)
  const tasks = useMemo(() => pendingTasks(model, threshold), [model, threshold])
  // Fresh from the AI, the model opens with the missing-data assistant.
  const [assistant, setAssistant] = useState(() => saved.version.origin === 'ai' && pendingTasks(saved.model, threshold).length > 0)

  const selectedOpening = model.openings.find((o) => o.id === selection) ?? null
  const selectedHeat = model.heatSources.find((h) => h.id === selection) ?? null
  const selectedGrille = model.roof.ceiling.grilles.find((g) => g.id === selection) ?? null
  /** What the arrow keys move over the plan: a heat source or a ceiling grille. */
  const selectedMovable = selectedHeat ?? selectedGrille
  // The two readings of the roof, when the advisor measured them on site.
  const { measuredSurfaceTempC, measuredUndersideTempC } = model.roof
  const roofReadings = measuredSurfaceTempC !== null || measuredUndersideTempC !== null ? { aboveC: measuredSurfaceTempC, belowC: measuredUndersideTempC, heatFluxWm2: null, outdoorC: null, measured: true } : null
  const errors = findings.filter((finding) => finding.severity === 'error').length
  const uncertain = model.openings.some((o) => isUncertain(o, threshold))
  // The air of the building as it is being drawn, in the design scenario.
  const { scenarios, parameters, location } = bundle.project
  const design = scenarios.find((s) => s.isDesign) ?? scenarios[0] ?? null
  const air = useAirBalance(projectId, { proposal: null, model }, design !== null && errors === 0, JSON.stringify([scenarios, parameters, location]))

  // An undo or a removal can take the selected element away.
  useEffect(() => {
    if (selection && ![...model.openings, ...model.heatSources, ...model.existingVentilation, ...model.roof.ceiling.grilles].some((item) => item.id === selection)) setSelection(null)
  }, [model, selection])

  const addOpening = (kind: OpeningKind = 'window') => {
    const opening = createOpening(model, kind)
    if (!opening) {
      notify.warning(t('noFreeWalls'))
      return
    }
    edit((m) => void m.openings.push(opening), { atomic: true })
    setSelection(opening.id)
    setTab('openings')
  }
  const removeOpening = (id: string) => {
    edit((m) => void (m.openings = m.openings.filter((o) => o.id !== id)), { atomic: true })
    if (selection === id) setSelection(null)
    // No confirmation: undo brings it back, and the toast says how.
    notify.info(t('openingRemoved', { id }), t('undoHint', { keys: formatKeys('mod+z')[0].join(isMac ? '' : '+') }))
  }
  const duplicateOpeningById = (id: string) => {
    const source = model.openings.find((o) => o.id === id)
    if (!source) return
    const copy = duplicateOpening(model, source)
    edit((m) => void m.openings.push(copy), { atomic: true })
    setSelection(copy.id)
    setTab('openings')
  }
  const nudge = (delta: number) => {
    if (!selectedOpening || pressedOnArrowControl()) return
    const id = selectedOpening.id
    edit((m) => {
      const o = m.openings.find((x) => x.id === id)
      if (o) setMeasure(o, 'positionM', clampPosition(m, o, o.positionM + delta))
    })
  }
  /** Moves a heat source over the floor or a grille over the ceiling: dragged in the 3D view, or nudged with the arrow keys. */
  const moveElement = (id: string, to: (x: number, y: number) => [number, number]) =>
    edit((m) => {
      const { lengthM, widthM } = m.envelope
      const place = (from: [number, number]): [number, number] => {
        const [x, y] = to(...from)
        return [Math.round(Math.min(Math.max(x, 0), lengthM) * 100) / 100, Math.round(Math.min(Math.max(y, 0), widthM) * 100) / 100]
      }
      const h = m.heatSources.find((x) => x.id === id)
      if (h) return void ([h.xM, h.yM] = place([h.xM ?? lengthM / 2, h.yM ?? widthM / 2]))
      const g = m.roof.ceiling.grilles.find((x) => x.id === id)
      if (g) [g.xM, g.yM] = place([g.xM, g.yM])
    })
  const nudgeMovable = (dx: number, dy: number) => {
    if (!selectedMovable || pressedOnArrowControl()) return
    moveElement(selectedMovable.id, (x, y) => [x + dx, y + dy])
  }
  const selectInView = (id: string | null) => {
    setSelection(id)
    if (id) setTab(model.openings.some((o) => o.id === id) ? 'openings' : model.roof.ceiling.grilles.some((g) => g.id === id) ? 'envelope' : 'heat')
  }
  /** Opens the tab (and selects the element) a finding is about. */
  const locate = (element: string) => {
    if (element === 'envelope' || element === 'roof') return setTab('envelope')
    if (element === 'openings' || element === 'questions') return setTab(element)
    selectInView(element)
  }
  const restore = (version: BuildingModel, number: number) => draft.replaceWith(version, t('restoredNote', { version: number }))

  // Shortcuts call through a ref, so they always act on the latest draft.
  const actions = { undo: draft.undo, redo: draft.redo, addOpening, removeOpening, duplicateOpeningById, nudge, nudgeMovable, selectedOpening, openAssistant: () => setAssistant(true), deselect: () => setSelection(null) }
  const latest = useRef(actions)
  latest.current = actions
  const hasSelection = selection !== null
  const hasOpening = selectedOpening !== null
  const hasMovable = selectedMovable !== null
  const hasTasks = tasks.length > 0
  useShortcuts(
    [
      { id: 'model.undo', keys: 'mod+z', group: 'editor', label: t('undo'), run: () => latest.current.undo() },
      { id: 'model.redo', keys: 'mod+shift+z', group: 'editor', label: t('redo'), run: () => latest.current.redo() },
      // While the assistant leads, the keys that edit the selection stay out of the way.
      ...(assistant ? [] : editingShortcuts()),
    ],
    [t, f, assistant, hasSelection, hasOpening, hasMovable, hasTasks],
  )
  function editingShortcuts(): Shortcut[] {
    const onOpening = (run: (id: string) => void) => unlessInTransientUi(() => latest.current.selectedOpening && run(latest.current.selectedOpening.id))
    const move = (keys: string, id: string, delta: number, label: string): Shortcut => ({ id, keys, group: 'editor', label, palette: false, run: unlessInTransientUi(() => latest.current.nudge(delta)) })
    return [
      { id: 'model.add-opening', keys: 'a', group: 'editor', label: t('scAddOpening'), run: unlessInTransientUi(() => latest.current.addOpening()) },
      ...(hasTasks ? [{ id: 'model.assistant', keys: 'mod+enter', group: 'editor' as const, label: t('completeMissing'), run: () => latest.current.openAssistant() }] : []),
      ...(hasSelection ? [{ id: 'model.deselect', keys: 'escape', group: 'editor' as const, label: t('scDeselect'), palette: false, run: unlessInTransientUi(() => latest.current.deselect()) }] : []),
      ...(hasOpening
        ? [
            { id: 'model.duplicate', keys: 'mod+d', group: 'editor' as const, label: t('scDuplicate'), run: onOpening((id) => latest.current.duplicateOpeningById(id)) },
            { id: 'model.remove', keys: 'delete', group: 'editor' as const, label: t('scRemove'), run: onOpening((id) => latest.current.removeOpening(id)) },
            { id: 'model.remove-backspace', keys: 'backspace', group: 'editor' as const, label: t('scRemove'), palette: false, run: onOpening((id) => latest.current.removeOpening(id)) },
            move('arrowleft', 'model.nudge-left', -NUDGE_M, t('scNudgeLeft', { step: f.length(NUDGE_M, 1) })),
            move('arrowright', 'model.nudge-right', NUDGE_M, t('scNudgeRight', { step: f.length(NUDGE_M, 1) })),
            move('shift+arrowleft', 'model.nudge-left-big', -NUDGE_BIG_M, t('scNudgeLeft', { step: f.length(NUDGE_BIG_M, 1) })),
            move('shift+arrowright', 'model.nudge-right-big', NUDGE_BIG_M, t('scNudgeRight', { step: f.length(NUDGE_BIG_M, 1) })),
          ]
        : []),
      ...(hasMovable
        ? ([['arrowleft', -1, 0], ['arrowright', 1, 0], ['arrowup', 0, 1], ['arrowdown', 0, -1]] as const).flatMap(([key, dx, dy]): Shortcut[] => [
            { id: `model.heat-${key}`, keys: key, group: 'editor', label: t('scNudgeHeat', { step: f.length(NUDGE_M, 1) }), palette: false, run: unlessInTransientUi(() => latest.current.nudgeMovable(dx * NUDGE_M, dy * NUDGE_M)) },
            { id: `model.heat-${key}-big`, keys: `shift+${key}`, group: 'editor', label: t('scNudgeHeat', { step: f.length(NUDGE_BIG_M, 1) }), palette: false, run: unlessInTransientUi(() => latest.current.nudgeMovable(dx * NUDGE_BIG_M, dy * NUDGE_BIG_M)) },
          ])
        : []),
    ]
  }

  const header = (
    <header className="flex shrink-0 items-center gap-2 border-b px-4 py-2">
      <h2 className="truncate text-sm font-semibold">{t('title')}</h2>
      <Pill title={te.dyn(`modelOrigin.${saved.version.origin}`)}>{t('versionPill', { version: saved.version.version })}</Pill>
      <div className="ml-auto flex items-center gap-0.5">
        <IconButton icon={Undo2Icon} label={t('undo')} keys="mod+z" disabled={!draft.canUndo} onClick={draft.undo} data-testid="model-undo" />
        <IconButton icon={Redo2Icon} label={t('redo')} keys="mod+shift+z" disabled={!draft.canRedo} onClick={draft.redo} data-testid="model-redo" />
      </div>
    </header>
  )

  const notices = (errors > 0 || (hasTasks && !assistant)) && (
    <div className="flex shrink-0 flex-col gap-2 border-b px-4 py-3">
      {errors > 0 && (
        <Notice
          tone="danger"
          title={t.n('errorsBlock', errors)}
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setAssistant(false)
                setTab('findings')
              }}
              data-testid="model-view-findings"
            >
              {t('viewFindings')}
            </Button>
          }
        />
      )}
      {hasTasks && !assistant && (
        <Notice
          tone="warning"
          title={t.n('missingData', tasks.length)}
          action={
            <Tip label={t('completeMissing')} keys="mod+enter">
              <Button size="sm" onClick={() => setAssistant(true)} data-testid="model-complete-missing">
                <WandSparklesIcon data-icon="inline-start" />
                {t('completeMissing')}
              </Button>
            </Tip>
          }
        >
          {t('missingDataText')}
        </Notice>
      )}
    </div>
  )

  return (
    <div className="h-full" data-testid="model-step">
      <StepSplit
        inspectorLabel={t('title')}
        viewport={
          <>
            <Viewer3D
              model={model}
              selection={selection}
              confidenceThreshold={threshold}
              roof={roofReadings}
              onSelect={assistant ? undefined : selectInView}
              onMoveElement={assistant ? undefined : (id, x, y) => moveElement(id, () => [x, y])}
            />
            <AirCard balance={air.balance} stale={air.stale} volumeM3={draft.geometry?.volumeM3 ?? null} targetAch={parameters.targetAch} scenario={design} />
            {uncertain && (
              <ViewportOverlay corner="bottom-left">
                <Glass className="gap-2 px-2.5 py-1.5">
                  <span className="size-3 shrink-0 rounded-sm" style={{ background: WARNING_CSS }} aria-hidden />
                  {t('lowConfidenceLegend')}
                </Glass>
              </ViewportOverlay>
            )}
          </>
        }
        inspector={
          <>
            {header}
            {notices}
            {assistant ? (
              <MissingDataAssistant model={model} threshold={threshold} photos={bundle.photos} edit={edit} onFocus={setSelection} onClose={() => setAssistant(false)} />
            ) : (
              <InspectorTabs
                tab={tab}
                onTab={setTab}
                projectId={projectId}
                draft={draft}
                threshold={threshold}
                photos={bundle.photos}
                selection={selection}
                onSelect={setSelection}
                onLocate={locate}
                onAddOpening={addOpening}
                onDuplicateOpening={duplicateOpeningById}
                onRemoveOpening={removeOpening}
                onRestore={restore}
              />
            )}
          </>
        }
      />
    </div>
  )
}
