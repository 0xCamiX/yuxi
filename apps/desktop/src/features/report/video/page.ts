// Everything the video writes over the scene: the cards with the logo, the
// titles, the figures and the result.

import { PALETTE_HEX } from '@yuxi/ui/features/viewer3d/scene/colors'
import type { VideoFormat } from '@yuxi/ui/lib/types'
import { parseAccent, readableOn, type Rgb } from '../accent'
import type { Caption, ResultRow, Story } from './story'
import { CUE, during, ease } from './timeline'

const FONT = '"Geist Variable", system-ui, "Segoe UI", sans-serif'
const COLOR = {
  text: '#ffffff', soft: '#d7e4df', faint: 'rgba(215,228,223,.72)', today: '#b4472a', hot: '#ff8a5c', cool: '#6cc6ff', good: '#58d27a',
  arrow: '#8fa79f', veil: '#07110f', rule: 'rgba(255,255,255,.14)', ink: '#16211e', muted: '#5a6a65',
}
const TONE: Record<ResultRow['tone'], string> = { good: COLOR.good, cool: COLOR.cool, plain: COLOR.text }

interface TextStyle {
  weight?: number
  color?: string
  align?: CanvasTextAlign
  spacing?: number
}
interface CardLine {
  text: string
  px: number
  weight: number
  color: string
}

const css = ([r, g, b]: Rgb) => `rgb(${r}, ${g}, ${b})`

/** The logo without the empty border many image files carry. */
async function loadLogo(source: string | null): Promise<HTMLCanvasElement | null> {
  if (!source) return null
  const image = new Image()
  image.src = source
  try {
    await image.decode()
  } catch {
    return null
  }
  const whole = document.createElement('canvas')
  ;[whole.width, whole.height] = [image.naturalWidth, image.naturalHeight]
  const c = whole.getContext('2d', { willReadFrequently: true })
  if (!c || whole.width === 0 || whole.height === 0) return null
  c.drawImage(image, 0, 0)
  const { data } = c.getImageData(0, 0, whole.width, whole.height)
  let [left, top, right, bottom] = [whole.width, whole.height, -1, -1]
  for (let y = 0; y < whole.height; y++) {
    for (let x = 0; x < whole.width; x++) {
      const i = 4 * (y * whole.width + x)
      if (data[i + 3] < 16 || Math.min(data[i], data[i + 1], data[i + 2]) > 244) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  if (right < left) return whole
  const trimmed = document.createElement('canvas')
  ;[trimmed.width, trimmed.height] = [right - left + 1, bottom - top + 1]
  trimmed.getContext('2d')!.drawImage(whole, -left, -top)
  return trimmed
}

export class FilmPage {
  readonly canvas = document.createElement('canvas')
  readonly c: CanvasRenderingContext2D
  private readonly tall: boolean
  private readonly accent: string
  private readonly onAccent: string

  /** Loads the font and the logo before anything is drawn. */
  static async open(story: Story, format: VideoFormat, width: number, height: number, brand: { accentColor: string; logo: string | null; companyName: string }): Promise<FilmPage> {
    const [logo] = await Promise.all([loadLogo(brand.logo), document.fonts.load(`600 40px ${FONT}`, 'Aáñ¿→³°')])
    return new FilmPage(story, format, width, height, parseAccent(brand.accentColor), logo, brand.companyName.trim())
  }

  private constructor(private story: Story, format: VideoFormat, private width: number, private height: number, accent: Rgb, private logo: HTMLCanvasElement | null, private company: string) {
    ;[this.canvas.width, this.canvas.height] = [width, height]
    this.c = this.canvas.getContext('2d', { alpha: false })!
    this.tall = format === 'vertical'
    this.accent = css(accent)
    this.onAccent = css(readableOn(accent))
  }

  // ---- Text ----

  private text(s: string, x: number, y: number, px: number, { weight = 600, color = COLOR.text, align = 'left', spacing = 0 }: TextStyle = {}) {
    const { c } = this
    c.font = `${weight} ${px}px ${FONT}`
    c.fillStyle = color
    c.textAlign = align
    c.textBaseline = 'alphabetic'
    c.letterSpacing = `${spacing}px`
    c.fillText(s, x, y)
    c.letterSpacing = '0px'
  }

  private widthOf(s: string, px: number, weight: number, spacing = 0) {
    const { c } = this
    c.font = `${weight} ${px}px ${FONT}`
    c.letterSpacing = `${spacing}px`
    const { width } = c.measureText(s)
    c.letterSpacing = '0px'
    return width
  }

  private wrap(s: string, max: number, px: number, weight: number): string[] {
    const lines: string[] = []
    let line = ''
    for (const word of s.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word
      if (line && this.widthOf(next, px, weight) > max) {
        lines.push(line)
        line = word
      } else line = next
    }
    return [...lines, line]
  }

  /** At most `most` lines, all about as long; the letters shrink when it takes more than that. */
  private fitted(s: string, max: number, px: number, weight: number, most: number): { px: number; lines: string[] } {
    let size = px
    while (size > px * 0.55 && (this.wrap(s, max, size, weight).length > most || this.wrap(s, max, size, weight).some((l) => this.widthOf(l, size, weight) > max))) size -= 2
    const count = this.wrap(s, max, size, weight).length
    let width = max
    while (width > 200 && this.wrap(s, width - 20, size, weight).length === count) width -= 20
    return { px: size, lines: this.wrap(s, width, size, weight) }
  }

  /** Draws with a share of opacity; what comes in rises a little into place. */
  private shown(alpha: number, draw: (rise: number) => void) {
    if (alpha <= 0.002) return
    this.c.save()
    this.c.globalAlpha *= alpha
    draw((1 - alpha) * 26)
    this.c.restore()
  }

  // ---- Pieces ----

  private caption({ span, tone, tag, text }: Caption, t: number) {
    this.shown(during(t, span), (rise) => {
      const { c, tall, width } = this
      const { px, lines } = this.fitted(text, tall ? width - 140 : width * 0.75, tall ? 66 : 58, 650, tall ? 3 : 2)
      const top = (tall ? 190 : 70) + rise
      const [chipPx, spacing] = [30, 3]
      const chip = this.widthOf(tag, chipPx, 700, spacing) + 48
      const left = tall ? (width - chip) / 2 : 80
      c.fillStyle = tone === 'today' ? COLOR.today : this.accent
      c.beginPath()
      c.roundRect(left, top, chip, 56, 28)
      c.fill()
      this.text(tag, left + 24, top + 39, chipPx, { weight: 700, spacing, color: tone === 'today' ? COLOR.text : this.onAccent })
      lines.forEach((line, i) => this.text(line, tall ? width / 2 : 80, top + 130 + i * px * 1.14, px, { weight: 650, align: tall ? 'center' : 'left' }))
    })
  }

  private figures(t: number) {
    const { tall, width, height, story } = this
    this.shown(during(t, CUE.todayFigures), (rise) => {
      const wide = tall ? width / story.figures.length : 520
      const grown = ease((t - CUE.todayFigures[0] - 0.1) / 1.2)
      story.figures.forEach(({ at, unit, poor }, i) => {
        const x = tall ? wide * (i + 0.5) : 80 + i * wide
        const base = height - (tall ? 330 : 130) + rise
        const align = tall ? 'center' : 'left'
        this.text(at(grown), x, base, tall ? 128 : 124, { weight: 750, color: poor ? COLOR.hot : COLOR.text, align, spacing: -3 })
        this.wrap(unit, wide - 50, 33, 500).forEach((line, k) => this.text(line, x, base + 52 + k * 40, 33, { weight: 500, color: COLOR.soft, align }))
      })
    })
  }

  private legend(t: number) {
    const { legend } = this.story
    if (!legend) return
    this.shown(during(t, CUE.legend), () => {
      const { c, tall, width, height } = this
      const long = 420
      const [x, y] = [tall ? (width - long) / 2 : 80, height - (tall ? 300 : 120)]
      const scale = c.createLinearGradient(x, 0, x + long, 0)
      PALETTE_HEX.forEach((hex, i) => scale.addColorStop(i / (PALETTE_HEX.length - 1), hex))
      c.fillStyle = scale
      c.beginPath()
      c.roundRect(x, y, long, 14, 7)
      c.fill()
      this.text(legend.fresh, x, y + 50, 29, { weight: 500, color: COLOR.soft })
      this.text(legend.hot, x + long, y + 50, 29, { weight: 500, color: COLOR.soft, align: 'right' })
    })
  }

  /** Darkens the top and the bottom, so the words read over any view. */
  private shade(alpha: number) {
    this.shown(alpha, () => {
      const { c, width, height } = this
      const band = height * 0.34
      for (const [from, to, y] of [[0, band, 0], [height, height - band, height - band]]) {
        const fill = c.createLinearGradient(0, from, 0, to)
        fill.addColorStop(0, 'rgba(6,14,12,.88)')
        fill.addColorStop(0.55, 'rgba(6,14,12,.62)')
        fill.addColorStop(1, 'rgba(6,14,12,0)')
        c.fillStyle = fill
        c.fillRect(0, y, width, band)
      }
    })
  }

  private results(t: number) {
    const alpha = during(t, CUE.results, 0.7)
    if (alpha <= 0) return
    const { c, tall, width, height } = this
    const { title, rows, verdict } = this.story.results
    const start = CUE.results[0]
    this.shown(alpha * 0.72, () => {
      c.fillStyle = COLOR.veil
      c.fillRect(0, 0, width, height)
    })
    this.shown(alpha, () => {
      const left = tall ? 90 : 250
      const right = width - left
      this.text(title, width / 2, tall ? 430 : 190, tall ? 76 : 70, { weight: 700, align: 'center' })
      rows.forEach((row, i) => {
        const y = tall ? 620 + i * 300 : 330 + i * 210
        const after = row.after(ease((t - start - 0.8 - i * 0.4) / 1.6))
        const now: TextStyle = { weight: 750, color: TONE[row.tone], align: 'right', spacing: -2 }
        this.shown(ease((t - start - 0.4 - i * 0.35) / 0.6), () => {
          if (tall) {
            this.text(row.name, left, y, 40, { weight: 500, color: COLOR.soft })
            if (row.before) {
              this.text(row.before, left, y + 120, 68, { color: row.poor ? COLOR.hot : COLOR.text })
              this.text('→', left + 330, y + 118, 64, { color: COLOR.arrow, align: 'center' })
            }
            this.text(after, right, y + 122, 104, now)
          } else {
            this.text(row.name, left, y + 78, 44, { weight: 500, color: COLOR.soft })
            if (row.before) {
              this.text(row.before, left + 890, y + 82, 66, { color: row.poor ? COLOR.hot : COLOR.text, align: 'right' })
              this.text('→', left + 965, y + 80, 58, { color: COLOR.arrow, align: 'center' })
            }
            this.text(after, right, y + 88, 100, now)
          }
          c.fillStyle = COLOR.rule
          c.fillRect(left, y + (tall ? 180 : 140), right - left, 2)
        })
      })
      if (verdict) this.shown(ease((t - start - 2.6) / 0.6), () => this.text(verdict, width / 2, tall ? 1590 : 952, tall ? 42 : 40, { weight: 650, color: COLOR.good, align: 'center' }))
    })
  }

  /** White card with the logo (the company's name without one); `lines` come in under it one by one. */
  private card(alpha: number, t: number, lines: CardLine[]) {
    this.shown(alpha, () => {
      const { c, tall, width, height, logo } = this
      c.fillStyle = '#ffffff'
      c.fillRect(0, 0, width, height)
      const bar = tall ? 1050 : 590
      const base = bar - 90
      const grown = 0.96 + 0.04 * ease(t / 1.4)
      if (logo) {
        const scale = Math.min(660 / logo.width, (tall ? 460 : 400) / logo.height) * grown
        const [w, h] = [logo.width * scale, logo.height * scale]
        c.imageSmoothingQuality = 'high'
        // Multiplied, the white background of the logo's file does not show as a box while the card fades in.
        c.globalCompositeOperation = 'multiply'
        c.drawImage(logo, (width - w) / 2, base - h, w, h)
        c.globalCompositeOperation = 'source-over'
      } else if (this.company) {
        const { px, lines: name } = this.fitted(this.company, width - 200, 96, 750, 3)
        name.forEach((line, i) => this.text(line, width / 2, base - (name.length - 1 - i) * px * 1.12, px, { weight: 750, color: COLOR.ink, align: 'center' }))
      }
      c.fillStyle = this.accent
      const long = 140 * ease((t - 0.3) / 0.8)
      c.fillRect((width - long) / 2, bar, long, 6)
      let y = bar + 40
      lines.forEach(({ text, px, weight, color }, i) => {
        const fit = this.fitted(text, width - 160, px, weight, 2)
        this.shown(ease((t - 0.4 - i * 0.18) / 0.6), () => fit.lines.forEach((line, k) => this.text(line, width / 2, y + (k + 1) * fit.px * 1.26, fit.px, { weight, color, align: 'center' })))
        y += fit.lines.length * fit.px * 1.26 + 8
      })
    })
  }

  /** Writes what belongs to the moment `t` over the scene already drawn. */
  draw(t: number) {
    const { story, tall, width, height } = this
    this.shade(ease((t - CUE.opening[0] - 0.2) / 0.8))
    for (const caption of story.captions) this.caption(caption, t)
    this.figures(t)
    this.legend(t)
    this.results(t)
    this.shown(during(t, CUE.note), () => {
      const { px, lines } = this.fitted(story.note, tall ? width - 160 : 760, tall ? 26 : 24, 450, 2)
      const [x, align]: [number, CanvasTextAlign] = tall ? [width / 2, 'center'] : [width - 60, 'right']
      lines.forEach((line, i) => this.text(line, x, height - (tall ? 120 : 40) - (lines.length - 1 - i) * px * 1.3, px, { weight: 450, color: COLOR.faint, align }))
    })
    const { opening, closing } = story
    this.card(1 - ease((t - CUE.opening[0]) / (CUE.opening[1] - CUE.opening[0])), t, [
      { text: opening.title, px: tall ? 62 : 60, weight: 700, color: COLOR.ink },
      { text: opening.project, px: tall ? 48 : 44, weight: 600, color: this.accent },
      ...(opening.place ? [{ text: opening.place, px: 36, weight: 450, color: COLOR.muted }] : []),
    ])
    this.card(ease((t - CUE.closing) / 0.8), t - CUE.closing, [
      { text: closing.question, px: tall ? 62 : 60, weight: 700, color: COLOR.ink },
      ...closing.contact.map((text, i) => ({ text, px: i === 0 ? (tall ? 50 : 46) : 40, weight: i === 0 ? 650 : 500, color: i === 0 ? this.accent : COLOR.muted })),
    ])
  }
}
