import type { Project } from '@/lib/types'

/** Every section of the site step edits the same project draft. */
export interface SectionProps {
  project: Project
  change: (mutate: (draft: Project) => void) => void
}
