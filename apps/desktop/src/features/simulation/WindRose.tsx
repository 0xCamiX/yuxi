// Compass to choose where the wind blows from. North is up and the building
// footprint is drawn with its real orientation, so it is plain which facade
// takes the wind. Click or drag to set the bearing; arrow keys when focused.

import { useRef } from 'react'
import { cn } from 'cn'
import { useT } from '@yuxi/ui/i18n'
import { compassPoint } from '@yuxi/ui/lib/format'
import { useUnits } from '@yuxi/ui/lib/units'

const POINTS = [0, 45, 90, 135, 180, 225, 270, 315]
/** Sixteen bearings: finer than the wind data deserves is false precision. Shift gives single degrees. */
const STEP_DEG = 22.5
const RADIUS = 70

const polar = (deg: number, r: number): [number, number] => [r * Math.sin((deg * Math.PI) / 180), -r * Math.cos((deg * Math.PI) / 180)]
const wrap = (deg: number) => Math.round((((deg % 360) + 360) % 360) * 10) / 10

export function WindRose({ direction, onChange, wallAAzimuthDeg, lengthM, widthM, hasWind, className }: {
  /** Bearing the wind blows from, in degrees clockwise from north. */
  direction: number
  onChange: (direction: number) => void
  /** Bearing wall A faces. */
  wallAAzimuthDeg: number
  lengthM: number
  widthM: number
  /** Without wind the arrow is hidden. */
  hasWind: boolean
  className?: string
}) {
  const t = useT('simulation')
  const te = useT('enums')
  const f = useUnits()
  const dragging = useRef(false)
  // The footprint fits a circle of radius 30.
  const scale = 30 / (Math.hypot(lengthM / 2, widthM / 2) || 1)
  const [w, h] = [lengthM * scale, widthM * scale]
  const [fromX, fromY] = polar(direction, RADIUS - 8)
  const [tipX, tipY] = polar(direction, 36)

  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const [dx, dy] = [e.clientX - (box.left + box.width / 2), e.clientY - (box.top + box.height / 2)]
    // Over the building there is no bearing to read.
    if (Math.hypot(dx, dy) < box.width * 0.17) return
    const step = e.shiftKey ? 1 : STEP_DEG
    const next = wrap(Math.round((Math.atan2(dx, -dy) * 180) / Math.PI / step) * step)
    if (next !== direction) onChange(next)
  }

  const onKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    const sign = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
    if (sign === 0) return
    e.preventDefault()
    const step = e.shiftKey ? 1 : STEP_DEG
    // From an in-between bearing the first press lands on the next step.
    const next = sign > 0 ? Math.floor(direction / step + 1e-6) * step + step : Math.ceil(direction / step - 1e-6) * step - step
    onChange(wrap(next))
  }

  return (
    <svg
      viewBox="-100 -100 200 200"
      role="slider"
      tabIndex={0}
      aria-label={t('windRoseLabel')}
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={direction}
      aria-valuetext={t('windRoseValue', { direction: te.dyn(`compass.${compassPoint(direction)}`), degrees: f.num(direction, 0) })}
      data-testid="wind-rose"
      className={cn('size-40 shrink-0 cursor-pointer touch-none rounded-full outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50', className)}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        dragging.current = true
        e.currentTarget.setPointerCapture(e.pointerId)
        pick(e)
      }}
      onPointerMove={(e) => {
        if (dragging.current) pick(e)
      }}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}
    >
      <circle r={RADIUS} strokeWidth={1.5} className="fill-card stroke-border" />
      {Array.from({ length: 16 }, (_, i) => {
        const [x1, y1] = polar(i * STEP_DEG, RADIUS)
        const [x2, y2] = polar(i * STEP_DEG, RADIUS - (i % 2 === 0 ? 7 : 4))
        return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={1} className="stroke-muted-foreground/60" />
      })}
      {POINTS.map((deg) => {
        const [x, y] = polar(deg, RADIUS + 15)
        const active = Math.abs(((direction - deg + 540) % 360) - 180) < 11.3
        return (
          <g
            key={deg}
            onPointerDown={(e) => {
              e.stopPropagation()
              if (deg !== direction) onChange(deg)
            }}
          >
            <circle cx={x} cy={y} r={12.5} className={active ? 'fill-primary stroke-primary' : 'fill-muted stroke-border'} />
            <text x={x} y={y + 4} textAnchor="middle" fontSize={10.5} fontWeight={700} className={active ? 'fill-primary-foreground' : 'fill-foreground'}>
              {te.dyn(`compassShort.${compassPoint(deg)}`)}
            </text>
          </g>
        )
      })}
      {/* Footprint turned to its orientation: unrotated, wall A faces south. */}
      <g transform={`rotate(${wallAAzimuthDeg - 180})`}>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} strokeWidth={1.2} className="fill-muted stroke-muted-foreground" />
        <line x1={-w / 2} y1={h / 2} x2={w / 2} y2={h / 2} strokeWidth={3} className="stroke-foreground" />
        <text x={0} y={h / 2 - 3} textAnchor="middle" fontSize={8} fontWeight={700} className="fill-foreground">
          A
        </text>
      </g>
      {hasWind && (
        <g className="fill-primary stroke-primary">
          <line x1={fromX} y1={fromY} x2={tipX} y2={tipY} strokeWidth={3.5} strokeLinecap="round" />
          <polygon points="0,-7 5,5 -5,5" stroke="none" transform={`translate(${tipX} ${tipY}) rotate(${direction + 180})`} />
        </g>
      )}
    </svg>
  )
}
