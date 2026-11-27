// The tabs of the model inspector: a fixed tab list over a scrolling body.

import { cn } from 'cn'
import { BrickWallIcon, DoorOpenIcon, FlameIcon, HistoryIcon, MessageCircleQuestionIcon, TriangleAlertIcon, WarehouseIcon, type LucideIcon } from 'lucide-react'
import { useT } from '@yuxi/ui/i18n'
import type { BuildingModel, OpeningKind, Photo } from '@yuxi/ui/lib/types'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { InspectorBody } from '@/features/workspace/layout'
import { isUncertain } from './openings'
import { EnvelopeTab } from './tabs/EnvelopeTab'
import { FindingsTab } from './tabs/FindingsTab'
import { HeatTab } from './tabs/HeatTab'
import { OpeningsTab } from './tabs/OpeningsTab'
import { QuestionsTab } from './tabs/QuestionsTab'
import { VersionsTab } from './tabs/VersionsTab'
import { WallsTab } from './tabs/WallsTab'
import type { useModelDraft } from './useModelDraft'

export type TabId = 'envelope' | 'walls' | 'openings' | 'heat' | 'questions' | 'findings' | 'versions'

const PANEL = 'flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden'
const COUNT_TONE = { neutral: 'text-muted-foreground', warning: 'text-warning', danger: 'text-destructive' }

export function InspectorTabs({ tab, onTab, projectId, draft, threshold, photos, selection, onSelect, onLocate, onAddOpening, onDuplicateOpening, onRemoveOpening, onRestore }: {
  tab: TabId
  onTab: (tab: TabId) => void
  projectId: string
  draft: ReturnType<typeof useModelDraft>
  threshold: number
  photos: Photo[]
  selection: string | null
  onSelect: (id: string | null) => void
  /** Shows the element a finding is about. */
  onLocate: (element: string) => void
  onAddOpening: (kind: OpeningKind) => void
  onDuplicateOpening: (id: string) => void
  onRemoveOpening: (id: string) => void
  onRestore: (model: BuildingModel, version: number) => void
}) {
  const t = useT('model')
  const { model, edit, findings, geometry, saveState } = draft
  const openQuestions = model.questions.filter((q) => !q.resolved)
  const errors = findings.some((finding) => finding.severity === 'error')
  const shared = { model, edit, findings }

  const tabs: { id: TabId; icon: LucideIcon; label: string; count?: number; tone?: keyof typeof COUNT_TONE }[] = [
    { id: 'envelope', icon: WarehouseIcon, label: t('tabEnvelope') },
    { id: 'walls', icon: BrickWallIcon, label: t('tabWalls') },
    { id: 'openings', icon: DoorOpenIcon, label: t('tabOpenings'), count: model.openings.length, tone: model.openings.some((o) => isUncertain(o, threshold)) ? 'warning' : 'neutral' },
    { id: 'heat', icon: FlameIcon, label: t('tabHeat'), count: model.heatSources.length + model.existingVentilation.length },
    { id: 'questions', icon: MessageCircleQuestionIcon, label: t('tabQuestions'), count: openQuestions.length, tone: openQuestions.some((q) => q.critical) ? 'danger' : 'warning' },
    { id: 'findings', icon: TriangleAlertIcon, label: t('tabFindings'), count: findings.length, tone: errors ? 'danger' : 'warning' },
    { id: 'versions', icon: HistoryIcon, label: t('tabVersions') },
  ]

  return (
    <Tabs value={tab} onValueChange={(value) => onTab(value as TabId)} className="min-h-0 flex-1 gap-0">
      <div className="shrink-0 overflow-x-auto border-b px-2 py-1">
        <TabsList variant="line" className="w-max justify-start">
          {tabs.map(({ id, icon: Icon, label, count, tone = 'neutral' }) => (
            <TabsTrigger key={id} value={id} className="flex-none px-2" data-testid={`model-tab-${id}`}>
              <Icon />
              {label}
              {!!count && <span className={cn('text-xs tabular-nums', COUNT_TONE[tone])}>{count}</span>}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      <TabsContent value="envelope" className={PANEL}>
        <InspectorBody>
          <EnvelopeTab {...shared} geometry={geometry} threshold={threshold} selection={selection} onSelect={onSelect} />
        </InspectorBody>
      </TabsContent>
      <TabsContent value="walls" className={PANEL}>
        <InspectorBody>
          <WallsTab {...shared} />
        </InspectorBody>
      </TabsContent>
      <TabsContent value="openings" className={PANEL}>
        <InspectorBody>
          <OpeningsTab {...shared} threshold={threshold} photos={photos} selection={selection} onSelect={onSelect} onAdd={onAddOpening} onDuplicate={onDuplicateOpening} onRemove={onRemoveOpening} />
        </InspectorBody>
      </TabsContent>
      <TabsContent value="heat" className={PANEL}>
        <InspectorBody>
          <HeatTab {...shared} selection={selection} onSelect={onSelect} />
        </InspectorBody>
      </TabsContent>
      <TabsContent value="questions" className={PANEL}>
        <InspectorBody>
          <QuestionsTab {...shared} />
        </InspectorBody>
      </TabsContent>
      <TabsContent value="findings" className={PANEL}>
        <InspectorBody>
          <FindingsTab findings={findings} onLocate={onLocate} />
        </InspectorBody>
      </TabsContent>
      <TabsContent value="versions" className={PANEL}>
        <InspectorBody>
          <VersionsTab projectId={projectId} saveState={saveState} onRestore={onRestore} />
        </InspectorBody>
      </TabsContent>
    </Tabs>
  )
}
