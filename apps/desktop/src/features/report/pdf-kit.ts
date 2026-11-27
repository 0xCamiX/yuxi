// Page primitives of the client report: an A4 sheet with a running cursor,
// headings, paragraphs, tables and the branded header and footer. Layout only:
// what the report says is decided in ./pdf.ts.
//
// The standard PDF font covers Latin-1 only, so every string goes through
// `latin1` (no arrows, no typographic dashes, no narrow spaces from Intl).

import { jsPDF } from 'jspdf'
import autoTable, { type CellDef, type Styles } from 'jspdf-autotable'
import type { Message } from '@yuxi/ui/lib/types'
import type { Dictionary } from '@yuxi/ui/i18n'
import type { Formatter } from '@yuxi/ui/lib/units'

export type Rgb = [number, number, number]
export type Cell = string | (CellDef & { content: string })
export type ColumnStyles = Record<number, Partial<Styles>>
export type ReportKey = keyof Dictionary['report'] & string

/** Everything language- and unit-dependent the report needs, for the language it is issued in. */
export interface ReportText {
  /** String of the `report` namespace. */
  t: (key: ReportKey, params?: Record<string, string | number | null | undefined>) => string
  /** Label of an enum value: `label('use', 'warehouse')`. */
  label: (prefix: string, value: string) => string
  /** Renders a core message. */
  say: (message: Message) => string
  f: Formatter
}

export const MARGIN = 16
export const PAGE_WIDTH = 210
export const PAGE_HEIGHT = 297
export const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN
/** Where content starts on pages after the first, under the running header. */
const TOP = 21
/** Space kept free at the bottom for the footer. */
const BOTTOM = 23

export const INK: Rgb = [27, 33, 38]
export const MUTED: Rgb = [92, 103, 112]
export const RULE: Rgb = [220, 217, 209]
export const PAPER: Rgb = [250, 249, 246]
export const GOOD: Rgb = [29, 122, 76]
export const SHORT: Rgb = [168, 89, 10]
const STRIPE: Rgb = [246, 245, 241]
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

const REPLACEMENTS: [RegExp, string][] = [
  [/[‘’‚′]/g, "'"],
  [/[“”„″]/g, '"'],
  [/[‐-―−]/g, '-'],
  [/…/g, '...'],
  [/[ -   　]/g, ' '],
  [/[​-‍﻿]/g, ''],
  [/€/g, 'EUR'],
  [/≥/g, '>='],
  [/≤/g, '<='],
  [/→/g, '->'],
  [/•/g, '·'],
]

/** Text the standard font can draw: typographic characters become plain ones, the rest `?`. */
export function latin1(text: string): string {
  let out = text.normalize('NFC')
  for (const [pattern, to] of REPLACEMENTS) out = out.replace(pattern, to)
  return out.replace(/[^\u0000-ÿ]/g, '?')
}

const cleanCell = (cell: Cell): Cell => (typeof cell === 'string' ? latin1(cell) : { ...cell, content: latin1(cell.content) })

/** Size (mm) that fits `box` keeping the image's aspect ratio. */
export function fitImage(doc: jsPDF, dataUrl: string, box: { width: number; height: number }): { width: number; height: number; format: string } | null {
  try {
    const props = doc.getImageProperties(dataUrl)
    if (!props.width || !props.height) return null
    const scale = Math.min(box.width / props.width, box.height / props.height)
    return { width: props.width * scale, height: props.height * scale, format: props.fileType || (dataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG') }
  } catch {
    // A logo the PDF library cannot read must not block the report.
    return null
  }
}

export class Sheet {
  readonly doc = new jsPDF({ unit: 'mm', format: 'a4' })
  /** Vertical cursor: where the next block starts. */
  y = MARGIN
  readonly accent: Rgb
  readonly onAccent: Rgb

  constructor(accentHex: string) {
    this.accent = parseAccent(accentHex)
    this.onAccent = readableOn(this.accent)
  }

  /** Starts a new page when `height` does not fit in what is left of this one. */
  ensure(height: number) {
    if (this.y + height > PAGE_HEIGHT - BOTTOM) {
      this.doc.addPage()
      this.y = TOP
    }
  }

  font(size: number, color: Rgb = INK, bold = false) {
    this.doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size).setTextColor(...color)
    return this.doc
  }

  text(text: string, x: number, y: number, align: 'left' | 'center' | 'right' = 'left') {
    this.doc.text(latin1(text), x, y, { align })
  }

  lines(text: string, width: number): string[] {
    return this.doc.splitTextToSize(latin1(text), width) as string[]
  }

  /** Section title. `keep` is the room (mm) the title needs under it, so it is never left alone at the foot of a page. */
  heading(text: string, keep = 34) {
    this.ensure(keep)
    this.y += 3
    this.font(12.5, this.accent, true)
    this.text(text, MARGIN, this.y)
    this.doc.setDrawColor(...this.accent).setLineWidth(0.4).line(MARGIN, this.y + 1.6, PAGE_WIDTH - MARGIN, this.y + 1.6)
    this.y += 7
  }

  paragraph(text: string, style: { size?: number; color?: Rgb; bold?: boolean } = {}) {
    const size = style.size ?? 9.5
    this.font(size, style.color ?? INK, style.bold)
    // A little short of the full width: viewers that substitute the font set slightly wider lines.
    const lines = this.lines(text, CONTENT_WIDTH - 1.5)
    const height = lines.length * size * 0.42
    this.ensure(height + 2)
    this.doc.text(lines, MARGIN, this.y)
    this.y += height + 2
  }

  table(head: string[], body: Cell[][], columns?: ColumnStyles) {
    autoTable(this.doc, {
      startY: this.y,
      head: [head.map(latin1)],
      body: body.map((row) => row.map(cleanCell)),
      theme: 'striped',
      margin: { left: MARGIN, right: MARGIN, top: TOP, bottom: BOTTOM },
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 1.5, textColor: INK, overflow: 'linebreak' },
      headStyles: { fillColor: this.accent, textColor: this.onAccent, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: STRIPE },
      columnStyles: columns,
    })
    this.y = this.tableEnd() + 5
  }

  /** `label: value` rows without rules, for data sheets. */
  pairs(rows: [string, string][]) {
    autoTable(this.doc, {
      startY: this.y,
      body: rows.map((row) => row.map(latin1)),
      theme: 'plain',
      margin: { left: MARGIN, right: MARGIN, top: TOP, bottom: BOTTOM },
      styles: { font: 'helvetica', fontSize: 9, cellPadding: 1.1, textColor: INK },
      columnStyles: { 0: { cellWidth: 62, textColor: MUTED } },
    })
    this.y = this.tableEnd() + 4
  }

  private tableEnd(): number {
    return (this.doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY
  }

  /**
   * Draws the running header (pages after the first) and the footer on every
   * page, once the content is laid out and the page count is known.
   */
  finish(chrome: { company: string; project: string; logo: string | null; footer: string; credits: string; page: (page: number, pages: number) => string }) {
    const doc = this.doc
    const pages = doc.getNumberOfPages()
    for (let page = 1; page <= pages; page++) {
      doc.setPage(page)
      if (page > 1) {
        let x = MARGIN
        const logo = chrome.logo ? fitImage(doc, chrome.logo, { width: 22, height: 7 }) : null
        if (chrome.logo && logo) {
          doc.addImage(chrome.logo, logo.format, x, 7 + (7 - logo.height) / 2, logo.width, logo.height, 'logo', 'FAST')
          x += logo.width + 3
        }
        this.font(8.5, this.accent, true)
        this.text(chrome.company, x, 11.8)
        this.font(8, MUTED)
        this.text(this.lines(chrome.project, 90)[0] ?? '', PAGE_WIDTH - MARGIN, 11.8, 'right')
        doc.setDrawColor(...this.accent).setLineWidth(0.3).line(MARGIN, 15, PAGE_WIDTH - MARGIN, 15)
      }
      doc.setDrawColor(...RULE).setLineWidth(0.2).line(MARGIN, PAGE_HEIGHT - 17, PAGE_WIDTH - MARGIN, PAGE_HEIGHT - 17)
      this.font(7.5, MUTED)
      const footer = chrome.footer ? this.lines(chrome.footer, CONTENT_WIDTH - 24).slice(0, 2) : []
      if (footer.length > 0) doc.text(footer, MARGIN, PAGE_HEIGHT - 13)
      this.text(chrome.page(page, pages), PAGE_WIDTH - MARGIN, PAGE_HEIGHT - 13, 'right')
      this.font(6.5, MUTED)
      this.text(this.lines(chrome.credits, CONTENT_WIDTH)[0] ?? '', MARGIN, PAGE_HEIGHT - 6.5)
    }
  }

  /** The finished document as base64, without the data-URL prefix. */
  base64(): string {
    return this.doc.output('datauristring').split(',')[1]
  }
}
