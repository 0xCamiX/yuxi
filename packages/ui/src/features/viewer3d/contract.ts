// Public surface of the 3D viewer. The model editor, the simulation, the
// proposal and the report all render the building through this component.

import type { BuildingModel, Catalog, FlowField, Proposal, Scenario } from '@yuxi/ui/lib/types'

/**
 * The roof as a heat source: the two readings that describe it (on top and
 * right below, at the highest part) and the heat it sends down.
 */
export interface RoofReadings {
  /** Outer face, in deg C; null when unknown. */
  aboveC: number | null
  /** Inner face, in deg C; null when unknown. */
  belowC: number | null
  /** Heat given to the air below, in W per m2 of roof; null when it was not simulated. */
  heatFluxWm2: number | null
  /** Outdoor air, to place the roof on the colour scale; null leaves the roof in its own colour. */
  outdoorC: number | null
  /** The readings were measured on site, not simulated. */
  measured: boolean
}

/** How the wind of one simulated scenario turns the turbines. */
export interface TurbineSpin {
  /** Wind at turbine height, in m/s. */
  windMs: number
  /**
   * Share of that wind each turbine takes: 0 stopped (below its start-up wind)
   * to 1 turning freely. By turbine model id; the engine names the existing
   * ones `existing-<throat in cm>`.
   */
  fraction: Record<string, number>
}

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
  /** Id of the highlighted opening, heat source, ceiling grille or existing ventilation item. */
  selection?: string | null
  onSelect?: (id: string | null) => void
  /**
   * Called while a heat source is dragged over the floor or a grille over the
   * ceiling, with the new plan position of its centre; without it they cannot be moved.
   */
  onMoveElement?: (id: string, xM: number, yM: number) => void
  /** Draws the roof as a heat source: its colour by temperature, its two readings and the heat it sends down. */
  roof?: RoofReadings | null
  /** Heat each source releases, in kW by source id (from the simulation); shown on its label. */
  heatPowerKw?: Record<string, number> | null
  /**
   * Turbine heads turn as fast as this wind drives them: fast in a strong wind,
   * slower as it drops, still below the start-up speed. Without it they stand still.
   */
  spin?: TurbineSpin | null
  /** AI-detected elements below this confidence are highlighted in amber. */
  confidenceThreshold?: number
  colorBy?: ColorBy
  /** No overlay controls or legends: only the scene (report captures). */
  bare?: boolean
  /**
   * The view sits in a page that scrolls (a shared link): the wheel and a
   * vertical swipe that start on it move the page, not the camera. Zoom is then
   * a pinch, or the wheel with Ctrl (Cmd on a Mac) held; dragging still turns
   * the building. It can change while the view is shown (a page that puts the
   * view on the whole screen gives the wheel back to it).
   */
  scrollsWithPage?: boolean
  /** Offers buttons to come closer and move away: for a page where the wheel scrolls. */
  zoomButtons?: boolean
  /** Size of every text label in the view, relative to the usual one (1). */
  labelScale?: number
  className?: string
}

/** Height of the reference human figure. */
export const PERSON_HEIGHT_M = 1.7
