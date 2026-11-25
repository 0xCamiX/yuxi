// Public surface of the 3D viewer. The model editor, the simulation, the
// proposal and the report all render the building through this component.

import type { BuildingModel, Catalog, FlowField, Proposal, Scenario } from '@/lib/types'

export interface Viewer3DHandle {
  /** JPEG data URL of the current frame, for the report. */
  capture: () => string
  /** Frames the whole building again. */
  fit: () => void
}

/** What the particle colour encodes. Blue is fresh (or slow) air, red is hot (or fast). */
export type ColorBy = 'temperature' | 'velocity'

export interface Viewer3DProps {
  model: BuildingModel
  /** Turbines and proposed louvers to draw; none when null. */
  proposal?: Proposal | null
  /** Needed to size the proposed turbines. */
  catalog?: Catalog | null
  /** Flow field to animate as particles. */
  field?: FlowField | null
  /** Draws the wind arrow for this scenario. */
  scenario?: Scenario | null
  /** Id of the highlighted opening, heat source or existing ventilation item. */
  selection?: string | null
  onSelect?: (id: string | null) => void
  /** Turbine heads rotate (wind above start-up speed). */
  spinning?: boolean
  /** AI-detected elements below this confidence are highlighted in amber. */
  confidenceThreshold?: number
  colorBy?: ColorBy
  /** No overlay controls or legends: only the scene (report captures). */
  bare?: boolean
  className?: string
}

/** Height of the reference human figure. */
export const PERSON_HEIGHT_M = 1.7
