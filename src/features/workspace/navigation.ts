// Which step of the project is showing. The workspace keeps this in sync with
// the `step` query parameter; any step can send the user to another one
// ("define the proposal in the next step").

import { create } from 'zustand'
import { PROJECT_STEPS, type ProjectStep } from '@/lib/routes'

interface WorkspaceNav {
  step: ProjectStep
  goTo: (step: ProjectStep) => void
  next: () => void
  previous: () => void
}

export const useWorkspaceNav = create<WorkspaceNav>((set, get) => ({
  step: 'site',
  goTo: (step) => set({ step }),
  next: () => set({ step: PROJECT_STEPS[Math.min(PROJECT_STEPS.length - 1, PROJECT_STEPS.indexOf(get().step) + 1)] }),
  previous: () => set({ step: PROJECT_STEPS[Math.max(0, PROJECT_STEPS.indexOf(get().step) - 1)] }),
}))
