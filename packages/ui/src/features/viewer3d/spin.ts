// How fast a turbine head is drawn turning. A wind turbine ventilator is a
// free-running drag rotor: its rim moves at a fraction of the wind speed, so a
// strong wind spins it fast, a breeze slowly and a small head faster than a
// large one.

import type { TurbineSpin } from './contract'

/** Rim speed of a free-running head relative to the wind (its tip-speed ratio). */
const TIP_SPEED_RATIO = 0.7
/**
 * Fastest rotation drawn (rad/s). Beyond it the twenty vanes of a head, seen
 * at sixty frames per second, would seem to stand still or to turn backwards.
 */
export const MAX_SPIN_RAD_S = 8
/** Key of the turbines already on the roof, as the engine names them. */
const EXISTING = 'existing-'

export const existingSpinKey = (throatCm: number) => `${EXISTING}${throatCm.toFixed(0)}`

/** Share of the wind a turbine takes, from 0 (stopped) to 1. */
function fractionOf(spin: TurbineSpin, key: string): number {
  if (key in spin.fraction) return spin.fraction[key]
  if (!key.startsWith(EXISTING)) return 0
  // Every existing turbine starts at the same wind: any of them tells the share.
  const other = Object.keys(spin.fraction).find((k) => k.startsWith(EXISTING))
  return other ? spin.fraction[other] : 0
}

/** Angular speed a head of that diameter is drawn with, in rad/s. Zero without wind, without data or below the start-up speed. */
export function spinRadPerS(spin: TurbineSpin | null | undefined, key: string, headDiameterM: number): number {
  if (!spin || !(spin.windMs > 0) || !(headDiameterM > 0)) return 0
  const fraction = Math.min(Math.max(fractionOf(spin, key), 0), 1)
  const real = (fraction * TIP_SPEED_RATIO * spin.windMs) / (headDiameterM / 2)
  // Faithful at low speed and flattening towards the limit, so a stronger wind always reads as a faster head.
  return MAX_SPIN_RAD_S * (1 - Math.exp(-real / MAX_SPIN_RAD_S))
}

/** The same speed in turns per minute, for a readout. */
export const toRpm = (radPerS: number) => (radPerS * 60) / (2 * Math.PI)
