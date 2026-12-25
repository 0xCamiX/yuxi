// The company's accent colour, as the report and the video use it.

export type Rgb = [number, number, number]

/** The dark ink of the texts. */
export const INK: Rgb = [27, 33, 38]
const FALLBACK_ACCENT: Rgb = [13, 107, 128]

/** `#rrggbb` to RGB; the house teal when empty or malformed. */
export function parseAccent(hex: string): Rgb {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim())
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : FALLBACK_ACCENT
}

/** White or ink, whichever reads better on `background`. */
export function readableOn(background: Rgb): Rgb {
  const [r, g, b] = background.map((c) => {
    const v = c / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? INK : [255, 255, 255]
}
