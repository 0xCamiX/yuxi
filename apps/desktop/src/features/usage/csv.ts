// CSV built in the browser and handed over as a download. The separator and
// the decimal mark follow the UI language, so the file opens in columns in a
// spreadsheet set to the same locale.

import type { Locale } from '@yuxi/ui/lib/types'

export function toCsv(header: string[], rows: (string | number)[][], locale: Locale): string {
  const separator = locale === 'es' ? ';' : ','
  const cell = (value: string | number) => {
    if (typeof value === 'number') return locale === 'es' ? String(value).replace('.', ',') : String(value)
    // A leading =, +, - or @ would be run as a formula by spreadsheet programs.
    const text = /^[=+\-@]/.test(value) ? `'${value}` : value
    return /[";,\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  return [header, ...rows].map((row) => row.map(cell).join(separator)).join('\r\n')
}

/** Saves `text` as a file through a temporary link; works in the desktop webview and in browsers. */
export function downloadCsv(fileName: string, text: string): void {
  // The byte-order mark makes Excel read the file as UTF-8.
  const url = URL.createObjectURL(new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
