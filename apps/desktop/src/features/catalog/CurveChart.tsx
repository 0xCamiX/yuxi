// Free-delivery flow versus wind as one thin line. The pointer does not have
// to hit the line: the nearest point by wind is read out above the plot.

import { useState, type PointerEvent } from 'react'
import { cn } from 'cn'
import { useT } from '@yuxi/ui/i18n'
import type { CurvePoint } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { flexNum } from './model'

// Canvas, in viewBox units.
const W = 320
const H = 184
const M = { left: 46, right: 14, top: 24, bottom: 34 }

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

/** `curve` must arrive sorted by wind. `highlight` marks the point being edited in the table. */
export function CurveChart({ curve, highlight, className }: { curve: CurvePoint[]; highlight?: CurvePoint | null; className?: string }) {
  const t = useT('catalog')
  const f = useUnits()
  const [hover, setHover] = useState<number | null>(null)
  if (curve.length === 0) return <div className="rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">{t('curveEmpty')}</div>

  const maxX = Math.max(5, ...curve.map((p) => p.windKmh))
  const maxY = Math.max(10, ...curve.map((p) => p.flowM3h))
  const base = H - M.bottom
  const x = (wind: number) => M.left + (wind / maxX) * (W - M.left - M.right)
  const y = (flow: number) => base - (flow / (maxY * 1.06)) * (base - M.top)
  const path = curve.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.windKmh).toFixed(1)} ${y(p.flowM3h).toFixed(1)}`).join(' ')
  const active = hover !== null ? curve[Math.min(hover, curve.length - 1)] : (highlight ?? null)
  const read = (p: CurvePoint) => t('curvePoint', { wind: flexNum(f, p.windKmh, 1), flow: f.num(p.flowM3h) })

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - box.left) / box.width) * W
    let nearest = 0
    curve.forEach((p, i) => {
      if (Math.abs(x(p.windKmh) - px) < Math.abs(x(curve[nearest].windKmh) - px)) nearest = i
    })
    setHover(nearest)
  }

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={t('curveAria', { points: curve.map(read).join('; ') })}
      className={cn('block h-auto w-full max-w-sm touch-pan-y text-[10px] tabular-nums select-none', className)}
      onPointerMove={onMove}
      onPointerDown={onMove}
      onPointerLeave={() => setHover(null)}
    >
      <text x={4} y={12} className="fill-muted-foreground">
        {t('curveFlow')}
      </text>
      {active && (
        <text x={W - M.right} y={12} textAnchor="end" className="fill-foreground text-[11px] font-semibold">
          {read(active)}
        </text>
      )}
      {niceTicks(maxY, 3).map((tick) => (
        <g key={tick}>
          <line x1={M.left} x2={W - M.right} y1={y(tick)} y2={y(tick)} className={tick === 0 ? 'stroke-foreground/30' : 'stroke-border'} strokeWidth={1} />
          <text x={M.left - 6} y={y(tick) + 3.5} textAnchor="end" className="fill-muted-foreground">
            {f.num(tick)}
          </text>
        </g>
      ))}
      {niceTicks(maxX, 4).map((tick) => (
        <text key={tick} x={x(tick)} y={base + 14} textAnchor="middle" className="fill-muted-foreground">
          {flexNum(f, tick, 1)}
        </text>
      ))}
      <text x={(M.left + W - M.right) / 2} y={H - 4} textAnchor="middle" className="fill-muted-foreground">
        {t('curveWind')}
      </text>
      {active && <line x1={x(active.windKmh)} x2={x(active.windKmh)} y1={M.top} y2={base} className="stroke-muted-foreground" strokeWidth={1} />}
      <path d={path} className="fill-none stroke-primary" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {curve.map((p, i) => (
        <circle key={i} cx={x(p.windKmh)} cy={y(p.flowM3h)} r={p === active ? 5.5 : 4} className="fill-primary stroke-popover" strokeWidth={2} />
      ))}
    </svg>
  )
}

/** The shape of the curve at a glance, for table rows. Decorative: the row already states the maximum flow. */
export function CurveSpark({ curve, className }: { curve: CurvePoint[]; className?: string }) {
  if (curve.length < 2) return null
  const [w, h, pad] = [64, 20, 2]
  const maxX = Math.max(1, ...curve.map((p) => p.windKmh))
  const maxY = Math.max(1, ...curve.map((p) => p.flowM3h))
  const path = curve.map((p, i) => `${i === 0 ? 'M' : 'L'}${(pad + (p.windKmh / maxX) * (w - 2 * pad)).toFixed(1)} ${(h - pad - (p.flowM3h / maxY) * (h - 2 * pad)).toFixed(1)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${w} ${h}`} aria-hidden className={cn('h-5 w-16 shrink-0', className)}>
      <path d={path} className="fill-none stroke-primary" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}
