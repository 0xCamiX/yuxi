// Sums and thresholds of an air balance, shared by the card, the editor and the PDF.

import type { AirFlows } from '@yuxi/ui/lib/types'

/** Decimals to write a target or a schedule with: none when it is a whole number. */
export const wholeDigits = (value: number) => (Number.isInteger(value) ? 0 : 1)

/** Everything that leaves the building. */
export const flowOut = (a: AirFlows) => a.openingsOutM3h + a.exhaustOutM3h + a.extractorsOutM3h

/** Worth telling: more than what the core takes as extracting (1 % of the needed flow). */
export const isReversed = (a: AirFlows) => a.extractorsInM3h > 0.01 * a.requiredFlowM3h
