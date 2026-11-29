// Scene palette. The building keeps the same colours on screen and in report
// captures; only the viewport background and the "ink" drawn straight on it
// (grid, dimension lines, north arrow) follow the app theme.

import * as THREE from 'three'
import type { ColorTone } from '@yuxi/ui/lib/types'

export const COLOR = {
  wall: 0xe9e4d9,
  partyWall: 0xb3ab9c,
  edge: 0x69747b,
  floor: 0xd6d1c6,
  accent: 0x0d6b80,
  warning: 0xf59e0b,
  window: 0x4aa3df,
  door: 0x8a6a4f,
  louver: 0x6f8590,
  proposed: 0x2fa36b,
  heat: 0xd92d20,
  heatEdge: 0x7a1a12,
  coated: 0xf6f5f0,
  probe: 0x1b2126,
  wind: 0x2c7be5,
  person: 0x2f4550,
  ceiling: 0xffffff,
  grille: 0x8fa3ad,
  grilleSlat: 0x35424a,
  polycarbonate: 0xcfe6f0,
  aluminium: 0xdde2e6,
  agedAluminium: 0x9aa3a8,
  skyLight: 0xffffff,
  groundLight: 0xb9b3a7,
} as const

export const ROOF_TONE: Record<ColorTone, number> = { light: 0xdcdcd6, medium: 0xa7a9a5, dark: 0x6c6e6b }

/** Text colour of the label sprites, which sit on a white translucent plate. */
export const LABEL = {
  wall: '#12313a',
  heat: '#a3160d',
  probe: '#1b2126',
  person: '#2f4550',
  dimension: '#1b2126',
  north: '#1b2126',
  wind: '#1d5fb8',
  plate: 'rgba(255,255,255,0.86)',
} as const

/** Lines drawn directly over the viewport background. */
export interface Ink {
  dimension: number
  north: number
  frame: number
  gridMajor: number
  gridMinor: number
}

export const INK: Record<'light' | 'dark', Ink> = {
  light: { dimension: 0x3d4a51, north: 0x1b2126, frame: 0x3d4a51, gridMajor: 0xb7c2c7, gridMinor: 0xcbd4d8 },
  dark: { dimension: 0xb4c0c7, north: 0xdde5ea, frame: 0x9fb0b8, gridMajor: 0x3b464d, gridMinor: 0x2a3237 },
}

/** Used when the `--viewport` CSS variable cannot be resolved, and for report captures. */
export const BACKGROUND = { light: 0xe4ebee, dark: 0x161b20 } as const

/** Particle scale: blue for fresh (or slow) air, red for hot (or fast). */
export const PALETTE_HEX = ['#2c5fd4', '#22b8cf', '#f2c230', '#e8542e'] as const
export const PALETTE = PALETTE_HEX.map((hex) => new THREE.Color(hex))

/** The same scale and the low-confidence amber as CSS, for the legends drawn in HTML. */
export const PALETTE_GRADIENT = `linear-gradient(90deg, ${PALETTE_HEX.join(', ')})`
export const WARNING_CSS = '#f59e0b'
