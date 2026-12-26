// The two temperatures a study tells when it includes the average of the day
// and the night: that one, and the peak of the day the other scenarios of the
// climate use.

import type { Scenario } from '@yuxi/ui/lib/types'

/** `null` when the project does not include the average. The peak is the design scenario when it is one of the hot ones. */
export function peakAndAverage(scenarios: Scenario[]): { peak: Scenario; average: Scenario } | null {
  const average = scenarios.find((s) => s.kind === 'day_night')
  const hot = scenarios.filter((s) => s.kind === 'calm' || s.kind === 'mean_wind' || s.kind === 'high_wind')
  const peak = hot.find((s) => s.isDesign) ?? hot.find((s) => s.kind === 'mean_wind') ?? hot[0]
  return average && peak ? { peak, average } : null
}
