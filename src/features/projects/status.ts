import type { Tone } from '@/components/fields'
import type { ProjectStatus } from '@/lib/types'

/** Pill tone for each stage of a project's life. */
export const STATUS_TONE: Record<ProjectStatus, Tone> = { capture: 'neutral', model: 'info', simulated: 'accent', reported: 'success' }

export const STATUS_ORDER: ProjectStatus[] = ['capture', 'model', 'simulated', 'reported']
