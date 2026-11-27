// Viewport of the proposal step: the building in 3D with the turbines, or the
// roof plan where they are dragged. While an alternative is previewed, it is
// drawn instead of the proposal in use and cannot be edited.

import { Button } from '@yuxi/ui/components/ui/button'
import { Glass, ViewportOverlay } from '@yuxi/ui/components/viewport'
import { RoofPlan } from '@yuxi/ui/features/proposal/RoofPlan'
import { Viewer3D } from '@yuxi/ui/features/viewer3d/Viewer3D'
import { useT } from '@yuxi/ui/i18n'
import type { Alternative, BuildingModel, Catalog, Proposal } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { Segmented } from '@/features/simulation/Segmented'

export type ProposalView = '3d' | 'plan'

export function ProposalViewport({ model, catalog, proposal, preview, view, onView, selectedGroup, onSelectGroup, onMove, onApply, onStopPreview }: {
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
  onMove: (group: number, index: number, position: [number, number]) => void
  onApply: (alternative: Alternative) => void
  onStopPreview: () => void
}) {
  const t = useT('proposal')
  const f = useUnits()
  const shown = preview ? preview.proposal : proposal

  return (
    <>
      {view === '3d' || !shown ? (
        <Viewer3D model={model} proposal={shown} catalog={catalog} />
      ) : (
        <div className="flex size-full flex-col items-center justify-center gap-3 px-10 pt-16 pb-6" data-testid="proposal-plan">
          <div className="relative min-h-0 w-full flex-1">
            <RoofPlan className="absolute inset-0" model={model} proposal={shown} selectedGroup={preview ? null : selectedGroup} onSelectGroup={preview ? undefined : onSelectGroup} onMove={preview ? undefined : onMove} />
          </div>
          <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <li className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-primary" />
              {preview ? t('legendTurbine') : t('legendTurbineDrag')}
            </li>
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
        </div>
      )}
      <ViewportOverlay corner="top-right">
        <Glass>
          <Segmented
            label={t('viewLabel')}
            value={view}
            onChange={onView}
            options={[
              { value: '3d', label: t('view3d'), hint: t('view3dHint'), keys: 'v', testId: 'proposal-view-3d' },
              { value: 'plan', label: t('viewPlan'), hint: shown ? t('viewPlanHint') : t('viewPlanEmpty'), keys: 'v', disabled: !shown, testId: 'proposal-view-plan' },
            ]}
          />
        </Glass>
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
      </ViewportOverlay>
    </>
  )
}
