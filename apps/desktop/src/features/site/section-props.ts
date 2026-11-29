import type { Project } from '@yuxi/ui/lib/types'

/** Every section of the site step edits the same project draft. */
export interface SectionProps {
  project: Project
  change: (mutate: (draft: Project) => void) => void
}
