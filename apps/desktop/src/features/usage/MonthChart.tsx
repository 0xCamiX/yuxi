// Spend per month as thin columns, oldest on the left. Each column's whole
// band is its hover target; the table under the chart carries every value.

import { useState } from 'react'
import { cn } from 'cn'
import { useT } from '@yuxi/ui/i18n'
import type { UsageSummary } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'

type Month = UsageSummary['byMonth'][number]

// Canvas, in viewBox units.
const W = 560
const H = 176
const M = { left: 54, right: 8, top: 22, bottom: 24 }
const MAX_MONTHS = 12
const MAX_BAR = 24

/** Axis ticks on round numbers (1, 2 or 5 per power of ten). */
function niceTicks(max: number, divisions: number): number[] {
  const raw = max / divisions
  const power = 10 ** Math.floor(Math.log10(raw))
  const fraction = raw / power
  const step = (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * power
  const ticks: number[] = []
  for (let i = 0; i * step <= max * 1.0001; i++) ticks.push(i * step)
  return ticks
}

/** A column with a rounded top and a square foot on the baseline. */
function column(x: number, top: number, width: number, base: number): string {
  const r = Math.min(4, width / 2, Math.max(0, base - top))
  return `M${x} ${base}V${top + r}Q${x} ${top} ${x + r} ${top}H${x + width - r}Q${x + width} ${top} ${x + width} ${top + r}V${base}Z`
}

export function MonthChart({ months, label, className }: { months: Month[]; label: (month: string) => string; className?: string }) {
  const t = useT('usage')
  const f = useUnits()
  const [hover, setHover] = useState<number | null>(null)
  const shown = [...months].sort((a, b) => a.month.localeCompare(b.month)).slice(-MAX_MONTHS)
  if (shown.length === 0) return null

  const tag = t.locale === 'es' ? 'es-CO' : 'en-US'
  const short = (key: string, withYear: boolean) => {
    const [year, month] = key.split('-').map(Number)
    if (!year || !month) return key
    return new Date(year, month - 1, 1).toLocaleString(tag, withYear ? { month: 'short', year: '2-digit' } : { month: 'short' })
  }
  const max = Math.max(0.01, ...shown.map((m) => m.costUsd))
  const ticks = niceTicks(max, 3)
  const top = Math.max(max, ticks[ticks.length - 1] ?? max)
  const base = H - M.bottom
  const band = (W - M.left - M.right) / shown.length
  const bar = Math.min(MAX_BAR, band * 0.6)
  const y = (cost: number) => base - (cost / top) * (base - M.top)
  const active = hover !== null ? shown[hover] : null

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={t('chartAria', { months: shown.map((m) => `${label(m.month)}: ${f.money(m.costUsd, 'USD')}`).join('; ') })}
      className={cn('block h-auto w-full max-w-2xl text-[10px] tabular-nums select-none', className)}
      onPointerLeave={() => setHover(null)}
    >
      {active && (
        <text x={W - M.right} y={12} textAnchor="end" className="fill-foreground text-[11px] font-semibold">
          {t('chartReadout', { month: label(active.month), cost: f.money(active.costUsd, 'USD'), calls: t.n('calls', active.calls, { count: f.num(active.calls) }) })}
        </text>
      )}
      {ticks.map((tick) => (
        <g key={tick}>
          <line x1={M.left} x2={W - M.right} y1={y(tick)} y2={y(tick)} className={tick === 0 ? 'stroke-foreground/30' : 'stroke-border'} strokeWidth={1} />
          <text x={M.left - 6} y={y(tick) + 3.5} textAnchor="end" className="fill-muted-foreground">
            {f.money(tick, 'USD')}
          </text>
        </g>
      ))}
      {shown.map((m, i) => {
        const x = M.left + i * band
        const january = m.month.endsWith('-01')
        return (
          <g key={m.month} onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)}>
            {/* The whole band is the target, so thin or empty columns are still easy to read. */}
            <rect x={x} y={M.top} width={band} height={base - M.top + M.bottom} className={hover === i ? 'fill-muted/60' : 'fill-transparent'} />
            {m.costUsd > 0 && <path d={column(x + (band - bar) / 2, y(m.costUsd), bar, base)} className={cn('fill-primary transition-opacity', hover !== null && hover !== i && 'opacity-60')} />}
            <text x={x + band / 2} y={base + 14} textAnchor="middle" className={hover === i ? 'fill-foreground' : 'fill-muted-foreground'}>
              {short(m.month, i === 0 || january)}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
