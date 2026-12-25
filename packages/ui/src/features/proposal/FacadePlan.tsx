// One wall seen from outside, with its openings and every fan on it: the ones
// already installed (grey: filled when they blow air in, hollow when they take
// it out; ringed in the accent colour when the proposal turns them around, and
// crossed out when it stops them) and the supply fans the proposal adds (in the
// accent colour). A fan that can be moved is dragged, or nudged with the arrow
// keys when focused, to the place it goes on the facade.

import { useRef, useState } from 'react'
import { cn } from 'cn'
import { useT } from '@yuxi/ui/i18n'
import { EXISTING_FAN_DIAMETER_CM, existingWallSpots, fanHeightRange, fanWall, maxHeight, wallLength, wallTop } from '@yuxi/ui/lib/geometry'
import { installedFanUse } from '@yuxi/ui/lib/installed-fans'
import type { BuildingModel, ExistingVentilation, InstalledFanChange, InstalledFanUse, Opening, SupplyFan, WallId, WallSpot } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'

/** Arrow-key step in metres; Shift moves a whole metre. */
const NUDGE_M = 0.25
/** Points along the wall that draw its top (a gable end is not flat). */
const PROFILE_STEPS = 24

/** A fan drawn on the facade: one unit of an installed group, or one of the proposal. */
type FanMark = { kind: 'existing' | 'proposed'; exhaust: boolean; use: InstalledFanUse | null; id: string; index: number; label: string; spot: WallSpot; diameterCm: number }

export function FacadePlan({ model, wall, proposed = [], louvers = [], existing, changes, selectedId, onSelect, onMoveProposed, onMoveExisting, className }: {
  model: BuildingModel
  wall: WallId
  /** Supply fans of the proposal; only those on `wall` are drawn. */
  proposed?: SupplyFan[]
  /** Louvers the proposal adds, drawn with the openings. */
  louvers?: Opening[]
  /** Installed ventilation to draw; by default the model's. */
  existing?: ExistingVentilation[]
  /** What the proposal does with the installed ones. */
  changes?: InstalledFanChange[]
  /** Id of the fan (proposal fan or installed group) shown as selected. */
  selectedId?: string | null
  onSelect?: (id: string) => void
  /** With it, the proposal's fans can be moved. */
  onMoveProposed?: (id: string, spot: WallSpot) => void
  /** With it, the installed fans can be moved: `index` is the unit within its group. */
  onMoveExisting?: (id: string, index: number, spot: WallSpot) => void
  className?: string
}) {
  const t = useT('proposal')
  const f = useUnits()
  const L = wallLength(model, wall)
  const H = maxHeight(model)
  const size = Math.max(L, H)
  const margin = size * 0.1
  const stroke = size * 0.004
  const font = size * 0.04
  const party = model.walls[wall].partyWall
  const svg = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<{ mark: FanMark; spot: WallSpot } | null>(null)
  // SVG y grows downwards: heights are measured up from the ground line.
  const y = (z: number) => H - z

  const marks: FanMark[] = [
    ...(existing ?? model.existingVentilation)
      .filter((v) => fanWall(v) === wall)
      .map((v) => ({ v, use: installedFanUse(v, changes) }))
      .flatMap(({ v, use }) =>
        existingWallSpots(model, v).map((spot, index) => ({ kind: 'existing' as const, exhaust: v.kind === 'exhaust_fan' && use !== 'blows_in', use, id: v.id, index, label: v.quantity > 1 ? `${v.id}·${index + 1}` : v.id, spot, diameterCm: v.diameterCm ?? EXISTING_FAN_DIAMETER_CM })),
      ),
    ...proposed.filter((fan) => fan.wall === wall).map((fan) => ({ kind: 'proposed' as const, exhaust: false, use: null, id: fan.id, index: 0, label: fan.id, spot: { positionM: fan.positionM, heightM: fan.heightM }, diameterCm: fan.diameterCm })),
  ]
  const movable = (m: FanMark) => (m.kind === 'proposed' ? !!onMoveProposed : !!onMoveExisting)
  const move = (m: FanMark, spot: WallSpot) => (m.kind === 'proposed' ? onMoveProposed?.(m.id, spot) : onMoveExisting?.(m.id, m.index, spot))
  const same = (a: FanMark, b: FanMark) => a.kind === b.kind && a.id === b.id && a.index === b.index

  const round = (v: number) => Math.round(v * 100) / 100
  /** Keeps the ring inside the wall: clear of its ends, over the floor and under the eave or the ceiling. */
  const clamp = (m: FanMark, position: number, height: number): WallSpot => {
    const r = m.diameterCm / 200
    const positionM = Math.min(Math.max(position, r), Math.max(r, L - r))
    const [low, high] = fanHeightRange(model, m.diameterCm)
    const top = Math.max(low, Math.min(high, wallTop(model, wall, positionM) - r - 0.1))
    return { positionM: round(positionM), heightM: round(Math.min(Math.max(height, low), top)) }
  }
  const toWall = (e: React.PointerEvent): [number, number] | null => {
    const matrix = svg.current?.getScreenCTM()
    if (!matrix) return null
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
    return [p.x, H - p.y]
  }

  const profile = Array.from({ length: PROFILE_STEPS + 1 }, (_, i) => {
    const s = (L * i) / PROFILE_STEPS
    return `${s},${y(wallTop(model, wall, s))}`
  })
  const outline = [`0,${y(0)}`, ...profile, `${L},${y(0)}`].join(' ')
  const ceiling = model.roof.ceiling.exists && model.roof.ceiling.heightM > 0 ? model.roof.ceiling.heightM : null
  const openings = [...model.openings.map((o) => ({ o, proposed: false })), ...louvers.map((o) => ({ o, proposed: true }))].filter(({ o }) => o.wall === wall)

  return (
    <svg
      ref={svg}
      viewBox={`${-margin} ${-margin} ${L + 2 * margin} ${H + 2 * margin}`}
      role="group"
      aria-label={t('facadeLabel', { wall })}
      data-testid="facade-plan"
      className={cn('size-full touch-none select-none', className)}
      onPointerMove={(e) => {
        if (!drag) return
        const p = toWall(e)
        if (p) setDrag({ ...drag, spot: clamp(drag.mark, p[0], p[1]) })
      }}
      onPointerUp={() => {
        if (!drag) return
        const { mark, spot } = drag
        if (spot.positionM !== mark.spot.positionM || spot.heightM !== mark.spot.heightM) move(mark, spot)
        setDrag(null)
      }}
      onPointerCancel={() => setDrag(null)}
    >
      <defs>
        <pattern id={`party-${wall}`} width={size * 0.03} height={size * 0.03} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1={0} y1={0} x2={0} y2={size * 0.03} strokeWidth={stroke} className="stroke-muted-foreground/40" />
        </pattern>
      </defs>
      <polygon points={outline} strokeWidth={stroke} className="fill-card stroke-muted-foreground" />
      {party && <polygon points={outline} fill={`url(#party-${wall})`} />}
      {ceiling !== null && ceiling < H && (
        <line x1={0} x2={L} y1={y(ceiling)} y2={y(ceiling)} strokeWidth={stroke * 0.8} strokeDasharray={`${size * 0.015} ${size * 0.01}`} className="stroke-muted-foreground/70" />
      )}
      <line x1={-margin * 0.6} x2={L + margin * 0.6} y1={y(0)} y2={y(0)} strokeWidth={stroke * 1.5} className="stroke-muted-foreground" />

      {openings.map(({ o, proposed }) => (
        <rect
          key={o.id}
          x={o.positionM - o.widthM / 2}
          y={y(o.sillHeightM + o.heightM)}
          width={o.widthM}
          height={o.heightM}
          strokeWidth={stroke}
          strokeDasharray={proposed ? `${size * 0.01} ${size * 0.007}` : undefined}
          className={cn(proposed ? 'fill-primary/10 stroke-primary' : o.kind === 'window' ? 'fill-accent stroke-muted-foreground/70' : 'fill-muted stroke-muted-foreground/70')}
        >
          <title>{o.id}</title>
        </rect>
      ))}

      {marks.map((m) => {
        const moving = drag !== null && same(drag.mark, m)
        const spot = moving ? drag.spot : m.spot
        const r = Math.max(m.diameterCm, 1) / 200
        const selected = selectedId === m.id
        const canMove = movable(m)
        return (
          <g key={`${m.kind}-${m.id}-${m.index}`}>
            <circle
              cx={spot.positionM}
              cy={y(spot.heightM)}
              r={moving ? r * 1.15 : r}
              strokeWidth={Math.max(r * 0.16, stroke * 1.5)}
              strokeDasharray={m.kind === 'existing' && m.use !== 'blows_in' ? `${r * 0.35} ${r * 0.2}` : undefined}
              role={canMove ? 'button' : 'img'}
              tabIndex={canMove ? 0 : undefined}
              aria-label={t(m.kind === 'proposed' ? 'facadeProposedFan' : m.use === 'blows_in' ? 'facadeReversedFan' : m.use === 'suspended' ? 'facadeSuspendedFan' : m.exhaust ? 'facadeExistingExhaust' : 'facadeExistingFan', { id: m.label, position: f.length(spot.positionM, 2), height: f.length(spot.heightM, 2) }) + (canMove ? ` ${t('facadeMoveHint')}` : '')}
              data-testid={`facade-fan-${m.kind}-${m.label}`}
              className={cn(
                'outline-none focus-visible:stroke-foreground',
                m.kind === 'proposed' ? 'fill-primary/80 stroke-primary' : m.use === 'blows_in' ? 'fill-muted-foreground/45 stroke-primary' : m.exhaust ? 'fill-background stroke-muted-foreground' : 'fill-muted-foreground/45 stroke-muted-foreground',
                selected && 'stroke-foreground',
                canMove && (moving ? 'cursor-grabbing' : 'cursor-grab'),
              )}
              onFocus={() => onSelect?.(m.id)}
              onPointerDown={(e) => {
                onSelect?.(m.id)
                if (!canMove) return
                e.preventDefault()
                e.currentTarget.focus()
                svg.current?.setPointerCapture(e.pointerId)
                setDrag({ mark: m, spot: m.spot })
              }}
              onKeyDown={(e) => {
                if (!canMove) return
                const step = e.shiftKey ? 1 : NUDGE_M
                const deltas: Record<string, [number, number] | undefined> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
                const delta = deltas[e.key]
                if (!delta) return
                e.preventDefault()
                move(m, clamp(m, m.spot.positionM + delta[0], m.spot.heightM + delta[1]))
              }}
            />
            {m.use === 'suspended' && (
              <path
                d={`M${spot.positionM - r} ${y(spot.heightM - r)}l${2 * r} ${-2 * r}m0 ${2 * r}l${-2 * r} ${-2 * r}`}
                strokeWidth={Math.max(r * 0.2, stroke * 1.5)}
                className="pointer-events-none stroke-destructive"
                data-testid={`facade-fan-off-${m.label}`}
              />
            )}
            <text x={spot.positionM} y={y(spot.heightM + r) - font * 0.4} fontSize={font} fontWeight={600} textAnchor="middle" className={cn('pointer-events-none', m.kind === 'existing' ? 'fill-muted-foreground' : 'fill-primary')}>
              {m.label}
            </text>
          </g>
        )
      })}

      <g fontSize={font} textAnchor="middle" className="pointer-events-none fill-muted-foreground tabular-nums">
        <text x={L / 2} y={y(0) + margin * 0.55}>{t('facadeWidth', { wall, length: f.length(L, 1) })}</text>
        <text x={0} y={y(0) + margin * 0.88} textAnchor="start">{`↑ ${t('facadeLeft')}`}</text>
        {party && (
          <text x={L / 2} y={y(H / 2)} fontWeight={600}>
            {t('facadeParty')}
          </text>
        )}
      </g>
    </svg>
  )
}
