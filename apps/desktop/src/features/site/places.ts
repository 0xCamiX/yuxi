// Names of towns, compared the way people write them.

import { fold } from '@yuxi/ui/lib/format'
import type { Place } from '@yuxi/ui/lib/types'

/** Whether what the advisor wrote already names that municipality. */
export const sameName = (written: string, municipality: string) => fold(written).includes(fold(municipality))

export interface NearTown { place: Place; km: number }

/** The town of the list closest to the point: a hint of where it is without network, not its municipality. */
export function nearestTown(places: Place[], lat: number, lon: number): NearTown | null {
  let best: NearTown | null = null
  for (const place of places) {
    const km = Math.hypot((place.lat - lat) * 111.2, (place.lon - lon) * 111.2 * Math.cos((lat * Math.PI) / 180))
    if (!best || km < best.km) best = { place, km }
  }
  return best
}
