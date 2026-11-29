// Missing-data assistant. After the AI builds the model, it walks the advisor
// through what it could not see or is unsure about, one item at a time, and
// asks only for that: the measurements of a window, the power of an oven, the
// bearing of the facade. Each step highlights its element in the 3D view and
// shows its photos.

import { useEffect, useRef, useState } from 'react'
import { ArrowLeftIcon, CircleCheckIcon, SkipForwardIcon, XIcon } from 'lucide-react'
import { Button } from '@yuxi/ui/components/ui/button'
import { IconButton, Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { BuildingModel, Photo } from '@yuxi/ui/lib/types'
import { Progress } from '@/components/ui/progress'
import { InspectorBody } from '@/features/workspace/layout'
import { BearingStep, CeilingStep, RoofStep } from './assistant/EnvelopeSteps'
import { HeatStep, QuestionStep, VentStep } from './assistant/ElementSteps'
import { OpeningStep, RemovedNotice } from './assistant/OpeningStep'
import { ConfirmButton, type StepProps } from './assistant/parts'
import { pendingTasks, taskFocus, type Task } from './assistant/tasks'
import type { EditModel } from './useModelDraft'

type Outcome = 'done' | 'skipped'

function TaskStep({ task, ...step }: StepProps & { task: Task }) {
  const { model } = step
  switch (task.kind) {
    case 'bearing': return <BearingStep {...step} />
    case 'roof': return <RoofStep {...step} />
    case 'ceiling': return <CeilingStep {...step} />
    case 'opening': {
      const opening = model.openings.find((o) => o.id === task.id)
      return opening ? <OpeningStep opening={opening} {...step} /> : <RemovedNotice />
    }
    case 'heat': {
      const source = model.heatSources.find((h) => h.id === task.id)
      return source ? <HeatStep source={source} {...step} /> : <RemovedNotice />
    }
    case 'vent': {
      const item = model.existingVentilation.find((v) => v.id === task.id)
      return item ? <VentStep item={item} {...step} /> : <RemovedNotice />
    }
    case 'question': {
      const question = model.questions.find((q) => q.id === task.id)
      return question ? <QuestionStep question={question} {...step} /> : <RemovedNotice />
    }
  }
}

export function MissingDataAssistant({ model, threshold, photos, edit, onFocus, onClose }: {
  model: BuildingModel
  /** Confidence below which an AI estimate must be confirmed. */
  threshold: number
  photos: Photo[]
  edit: EditModel
  /** Highlights the element of the current step in the 3D view. */
  onFocus: (id: string | null) => void
  onClose: () => void
}) {
  const t = useT('model')
  const tc = useT('common')
  // The list is fixed when the assistant opens, so that "back" returns to items already settled.
  const [queue, setQueue] = useState<Task[]>(() => pendingTasks(model, threshold))
  const [index, setIndex] = useState(0)
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({})
  const task: Task | undefined = queue[index]
  const remaining = pendingTasks(model, threshold)

  const focus = useRef(onFocus)
  focus.current = onFocus
  const focused = taskFocus(task)
  useEffect(() => focus.current(focused), [focused])

  const settle = (outcome: Outcome) => {
    if (task) setOutcomes((current) => ({ ...current, [task.key]: outcome }))
    setIndex((i) => i + 1)
  }
  const back = () => setIndex((i) => Math.max(0, i - 1))
  const reviewRemaining = () => {
    setQueue(remaining)
    setOutcomes({})
    setIndex(0)
  }

  const header = (
    <header className="flex shrink-0 flex-col gap-2 border-b px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{task ? t('assistantProgress', { position: index + 1, total: queue.length }) : t('assistantTitle')}</h2>
        <IconButton icon={XIcon} label={t('assistantExit')} onClick={onClose} data-testid="assistant-exit" />
      </div>
      <Progress value={queue.length > 0 ? (100 * Math.min(index, queue.length)) / queue.length : 100} aria-label={t('assistantTitle')} />
    </header>
  )

  if (!task) {
    const confirmed = Object.values(outcomes).filter((o) => o === 'done').length
    const left = remaining.length
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-testid="missing-data-assistant">
        {header}
        <InspectorBody>
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-8 text-center" data-testid="assistant-summary">
            <CircleCheckIcon className={left > 0 ? 'size-8 text-warning' : 'size-8 text-success'} />
            <div className="flex flex-col gap-1">
              <h3 className="text-sm font-semibold">{left > 0 ? t.n('assistantLeft', left) : t('assistantAllConfirmed')}</h3>
              <p className="text-sm leading-snug text-muted-foreground">{left > 0 ? t('assistantLeftText') : t('assistantAllConfirmedText')}</p>
              {confirmed > 0 && <p className="text-xs text-muted-foreground">{t.n('assistantConfirmedCount', confirmed)}</p>}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="ghost" size="sm" disabled={queue.length === 0} onClick={back}>
              <ArrowLeftIcon data-icon="inline-start" />
              {tc('back')}
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              {left > 0 && (
                <Button variant="outline" onClick={reviewRemaining} data-testid="assistant-review">
                  {t('assistantReview')}
                </Button>
              )}
              <ConfirmButton label={t('assistantClose')} onConfirm={onClose} />
            </div>
          </div>
        </InspectorBody>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="missing-data-assistant">
      {header}
      <InspectorBody>
        {/* The key resets the state of the step when the task changes. */}
        <TaskStep key={task.key} task={task} model={model} edit={edit} photos={photos} onDone={() => settle('done')} />
        {focused && <p className="text-xs text-muted-foreground">{t('assistantHighlighted')}</p>}
      </InspectorBody>
      <footer className="flex shrink-0 items-center justify-between gap-2 border-t px-4 py-2">
        <Button variant="ghost" size="sm" disabled={index === 0} onClick={back} data-testid="assistant-back">
          <ArrowLeftIcon data-icon="inline-start" />
          {tc('back')}
        </Button>
        <Tip label={t('assistantSkipHint')}>
          <Button variant="ghost" size="sm" onClick={() => settle('skipped')} data-testid="assistant-skip">
            {t('assistantSkip')}
            <SkipForwardIcon data-icon="inline-end" />
          </Button>
        </Tip>
      </footer>
    </div>
  )
}
