// The seven steps of a project as one horizontal strip. Nothing forces the
// order: every step is always one click (or one digit) away, and each shows
// whether it is complete, needs attention or has not been started.

import { cn } from 'cn'
import { CheckIcon, TriangleAlertIcon } from 'lucide-react'
import { Tip } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { ProjectStep } from '@/lib/routes'
import type { StepState, StepStatus } from './step-state'

export interface StepItem {
  id: ProjectStep
  label: string
  status: StepStatus
}

const STATE_LABEL = { complete: 'stateComplete', attention: 'stateAttention', empty: 'stateEmpty' } as const

function StateMark({ state }: { state: StepState }) {
  if (state === 'complete') return <CheckIcon className="size-3.5 shrink-0 text-success" aria-hidden />
  if (state === 'attention') return <TriangleAlertIcon className="size-3.5 shrink-0 text-warning" aria-hidden />
  return null
}

export function Stepper({ steps, active, onSelect }: { steps: StepItem[]; active: ProjectStep; onSelect: (step: ProjectStep) => void }) {
  const t = useT('workspace')
  return (
    <nav aria-label={t('stepsLabel')} className="overflow-x-auto px-4" data-testid="stepper">
      <ol className="flex min-w-max items-stretch gap-1">
        {steps.map((step, i) => {
          const current = step.id === active
          return (
            <li key={step.id} className="flex items-stretch">
              <Tip
                side="bottom"
                keys={String(i + 1)}
                label={
                  <span className="flex flex-col gap-0.5 py-0.5">
                    <span className="font-medium">{step.label}</span>
                    <span className="opacity-80">{step.status.hint}</span>
                  </span>
                }
              >
                <button
                  type="button"
                  data-testid={`step-${step.id}`}
                  data-state={step.status.state}
                  aria-current={current ? 'step' : undefined}
                  onClick={() => onSelect(step.id)}
                  className={cn(
                    'group/step relative flex h-10 items-center gap-2 rounded-t-md px-2.5 text-sm whitespace-nowrap outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
                    'after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:transition-colors',
                    current ? 'font-medium text-foreground after:bg-primary' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                  )}
                >
                  <span
                    className={cn(
                      'flex size-5 shrink-0 items-center justify-center rounded-full text-[0.6875rem] font-semibold tabular-nums',
                      current ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground group-hover/step:text-foreground',
                    )}
                  >
                    {i + 1}
                  </span>
                  {step.label}
                  <StateMark state={step.status.state} />
                  <span className="sr-only">{t(STATE_LABEL[step.status.state])}</span>
                </button>
              </Tip>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
