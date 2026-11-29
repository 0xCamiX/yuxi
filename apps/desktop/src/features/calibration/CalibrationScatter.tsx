// Measured against simulated flow for one model. On the 1:1 line the model
// predicts what the anemometer read; above it the turbine moves more air than
// predicted. The pointer only has to be near a reading to select it.

import type { PointerEvent } from 'react'
import { useT } from '@yuxi/ui/i18n'
import type { EvaluatedMeasurement } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'

// Canvas, in viewBox units.
const W = 280
const H = 216
const M = { left: 48, right: 14, top: 14, bottom: 34 }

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

export function CalibrationScatter({ readings, activeId, onActive }: { readings: EvaluatedMeasurement[]; activeId: string | null; onActive: (id: string | null) => void }) {
  const t = useT('calibration')
  const f = useUnits()
  const max = Math.max(10, ...readings.flatMap((e) => [e.measuredFlowM3h, e.simulatedFlowM3h])) * 1.08
  const base = H - M.bottom
  const x = (flow: number) => M.left + (flow / max) * (W - M.left - M.right)
  const y = (flow: number) => base - (flow / max) * (base - M.top)
  const ticks = niceTicks(max, 3)
  const active = readings.find((e) => e.measurement.id === activeId) ?? null

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - box.left) / box.width) * W
    const py = ((e.clientY - box.top) / box.height) * H
    let nearest: EvaluatedMeasurement | null = null
    let best = Infinity
    for (const r of readings) {
      const d = (x(r.simulatedFlowM3h) - px) ** 2 + (y(r.measuredFlowM3h) - py) ** 2
      if (d < best) [best, nearest] = [d, r]
    }
    onActive(nearest?.measurement.id ?? null)
  }

  return (
    <figure className="flex min-w-0 flex-col gap-1.5">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={t('scatterAria', { count: readings.length })}
        className="block h-auto w-full max-w-xs touch-pan-y text-[10px] tabular-nums select-none"
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => onActive(null)}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={M.left} x2={W - M.right} y1={y(tick)} y2={y(tick)} className={tick === 0 ? 'stroke-foreground/30' : 'stroke-border'} strokeWidth={1} />
            <text x={M.left - 6} y={y(tick) + 3.5} textAnchor="end" className="fill-muted-foreground">
              {f.num(tick)}
            </text>
            <text x={x(tick)} y={base + 13} textAnchor="middle" className="fill-muted-foreground">
              {f.num(tick)}
            </text>
          </g>
        ))}
        <line x1={x(0)} y1={y(0)} x2={x(max)} y2={y(max)} className="stroke-muted-foreground" strokeWidth={1} />
        <text x={x(max) - 4} y={y(max) + 12} textAnchor="end" className="fill-muted-foreground">
          {t('scatterIdentity')}
        </text>
        <text x={(M.left + W - M.right) / 2} y={H - 4} textAnchor="middle" className="fill-muted-foreground">
          {t('scatterSimulated')}
        </text>
        <text transform={`translate(10 ${(M.top + base) / 2}) rotate(-90)`} textAnchor="middle" className="fill-muted-foreground">
          {t('scatterMeasured')}
        </text>
        {readings.map((r) => (
          <circle key={r.measurement.id} cx={x(r.simulatedFlowM3h)} cy={y(r.measuredFlowM3h)} r={r === active ? 5.5 : 4} className="fill-primary stroke-card" strokeWidth={2} />
        ))}
      </svg>
      <figcaption className="min-h-8 text-xs leading-snug text-muted-foreground">
        {active ? (
          <>
            <span className="font-medium text-foreground">{active.measurement.site}</span>
            {' · '}
            {t('scatterReading', { measured: f.num(active.measuredFlowM3h), simulated: f.num(active.simulatedFlowM3h), ratio: f.num(active.ratio, 2) })}
          </>
        ) : (
          t('scatterHint')
        )}
      </figcaption>
    </figure>
  )
}
