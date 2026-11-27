import type { Tone } from '@yuxi/ui/components/fields'
import type { ProjectStatus } from '@yuxi/ui/lib/types'

/** Pill tone for each stage of a project's life. */
export const STATUS_TONE: Record<ProjectStatus, Tone> = { capture: 'neutral', model: 'info', simulated: 'accent', reported: 'success' }

export const STATUS_ORDER: ProjectStatus[] = ['capture', 'model', 'simulated', 'reported']
