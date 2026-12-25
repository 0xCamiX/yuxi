// When everything happens in the video, in seconds. The music was written for
// these times: it opens to major at `proposal` and ends under `closing`.

export const DURATION_S = 47

export const CUE = {
  /** Opening card, gone at the end of this span. */
  opening: [3.2, 4],
  todayOutside: [4.3, 8.1],
  todayInside: [8.5, 14.8],
  todayFigures: [9.2, 14.8],
  proposal: [15.7, 24],
  proposalMore: [24.2, 27.6],
  airIn: [27.9, 32],
  airOut: [32.2, 36.8],
  legend: [28.2, 36.8],
  results: [37, 43.4],
  note: [4.3, 43.2],
  closing: 43.2,
} as const

/** When each stage of the scene comes in over the one before. */
export const CUTS = {
  today: [0, 0.1],
  inside: [7.2, 8.8],
  proposal: [14.6, 15.8],
  air: [27.2, 28.6],
} as const
export type Stage = keyof typeof CUTS

/** Turbines land one after another over this span. */
export const LANDING = [16.4, 19.5] as const

export const clamp = (x: number, low = 0, high = 1) => Math.min(Math.max(x, low), high)
/** 0 to 1, starting and ending still. */
export const ease = (x: number) => {
  const k = clamp(x)
  return k * k * k * (k * (6 * k - 15) + 10)
}
/** 0, then 1 between `from` and `to`, then 0 again. */
export const during = (t: number, [from, to]: readonly [number, number], fade = 0.5) => Math.min(ease((t - from) / fade), 1 - ease((t - to + fade) / fade))
