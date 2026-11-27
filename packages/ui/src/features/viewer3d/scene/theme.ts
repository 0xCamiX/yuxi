// The viewport background follows the app theme: it is the `--viewport` design
// token, resolved to sRGB here because three.js cannot parse `oklch()`.

import { BACKGROUND, INK, type Ink } from './colors'

export interface ViewportTheme {
  /** Background as 0xrrggbb. */
  background: number
  dark: boolean
  ink: Ink
}

/** Fixed light look: report captures must not depend on the theme of whoever generates them. */
export const PRINT_THEME: ViewportTheme = { background: BACKGROUND.light, dark: false, ink: INK.light }

const SENTINEL = '#010203'

/** Resolves any CSS colour the browser understands to [r, g, b] bytes, or null. */
function resolveCssColor(value: string): [number, number, number] | null {
  if (!value) return null
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.canvas.width = ctx.canvas.height = 1
  ctx.fillStyle = SENTINEL
  ctx.fillStyle = value
  // An unsupported colour leaves the previous fill style in place.
  if (ctx.fillStyle === SENTINEL && value.replace(/\s/g, '').toLowerCase() !== SENTINEL) return null
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
  return [r, g, b]
}

/** Reads the current theme from the document. */
export function readViewportTheme(): ViewportTheme {
  const root = document.documentElement
  const rgb = resolveCssColor(getComputedStyle(root).getPropertyValue('--viewport').trim())
  if (!rgb) {
    const dark = root.classList.contains('dark')
    return { background: dark ? BACKGROUND.dark : BACKGROUND.light, dark, ink: dark ? INK.dark : INK.light }
  }
  const [r, g, b] = rgb
  const dark = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.45
  return { background: (r << 16) | (g << 8) | b, dark, ink: dark ? INK.dark : INK.light }
}

/** Calls `onChange` whenever the theme class of the document changes. Returns the unsubscribe function. */
export function watchTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}
