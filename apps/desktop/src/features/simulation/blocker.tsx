// Why the engine cannot run yet, shared by the simulation, proposal and report
// steps: the action is disabled and this says what is missing and where to fix it.

import { Button } from '@yuxi/ui/components/ui/button'
import { Notice } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import { useWorkspaceNav } from '@/features/workspace/navigation'
import type { ProjectStep } from '@/lib/routes'
import { useBundle } from '@/stores/project'
import { blockingFindings } from './useSimulation'

export interface Blocker {
  text: string
  hint: string
  /** Step where the missing data is entered. */
  step: ProjectStep
  action: string
}

/** Null when the project has a valid model and at least one scenario. */
export function useBlocker(): Blocker | null {
  const t = useT('simulation')
  const bundle = useBundle()
  if (!bundle.model) return { text: t('needsModel'), hint: t('needsModelHint'), step: 'model', action: t('goToModel') }
  if (blockingFindings(bundle).length > 0) return { text: t('modelHasErrors'), hint: t('modelHasErrorsHint'), step: 'model', action: t('goToModel') }
  if (bundle.project.scenarios.length === 0) return { text: t('needsScenarios'), hint: t('needsScenariosHint'), step: 'climate', action: t('goToClimate') }
  return null
}

export function BlockerNotice({ blocker, className }: { blocker: Blocker; className?: string }) {
  const goTo = useWorkspaceNav((s) => s.goTo)
  return (
    <Notice
      tone="warning"
      title={blocker.text}
      className={className}
      action={
        <Button size="sm" variant="outline" onClick={() => goTo(blocker.step)}>
          {blocker.action}
        </Button>
      }
    >
      {blocker.hint}
    </Notice>
  )
}
