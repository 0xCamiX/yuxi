// Roof seen from above with the position of each turbine. Wall A is at the
// bottom, as in the capture guide. With `onMove`, a turbine can be dragged (or
// nudged with the arrow keys when focused) to another place.

import { useRef, useState } from 'react'
import { cn } from 'cn'
import { useT } from '@yuxi/ui/i18n'
import { nearestDistance, snapToGuides } from '@yuxi/ui/lib/align'
import { pointOnWall, roofPlanLines } from '@yuxi/ui/lib/geometry'
import type { BuildingModel, Proposal } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'

/** Arrow-key step in metres; Shift moves a whole metre. */
const NUDGE_M = 0.25

/** One turbine of a proposal: its group and its place in it. */
export interface PlanUnit { group: number; index: number }

export function RoofPlan({ model, proposal, selectedGroup, onSelectGroup, onMove, fresh, className }: {
  model: BuildingModel
  proposal: Proposal
  /** Group whose turbines are emphasized. */
  selectedGroup?: number | null
  onSelectGroup?: (group: number) => void
  /** Called with the new plan position (metres) when a turbine is dropped or nudged. */
  onMove?: (group: number, index: number, position: [number, number]) => void
  /** Turbines just added, ringed until they are dragged to their place. */
  fresh?: PlanUnit[]
  className?: string
}) {
  const t = useT('proposal')
  const f = useUnits()
  const { lengthM: L, widthM: W } = model.envelope
  const size = Math.max(L, W)
  const margin = size * 0.09
  const radius = size * 0.014 + 0.25
  const stroke = size * 0.006
  const svg = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<{ group: number; index: number; x: number; y: number; guideX: number | null; guideY: number | null; nearest?: number | null } | null>(null)
  // SVG y grows downwards: flipped so wall A is at the bottom.
  const y = (v: number) => W - v

  const clamp = (px: number, py: number): [number, number] => {
    const edge = Math.min(0.4, L / 4, W / 4)
    return [Math.min(Math.max(px, edge), L - edge), Math.min(Math.max(py, edge), W - edge)]
  }
  const toPlan = (e: React.PointerEvent): [number, number] | null => {
    const matrix = svg.current?.getScreenCTM()
    if (!matrix) return null
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
    return clamp(p.x, W - p.y)
  }
  const round = (v: number) => Math.round(v * 100) / 100

  return (
    <svg
      ref={svg}
      viewBox={`${-margin} ${-margin} ${L + 2 * margin} ${W + 2 * margin}`}
      role="group"
      aria-label={t('planLabel')}
      data-testid="roof-plan"
      className={cn('size-full touch-none select-none', className)}
      onPointerMove={(e) => {
        if (!drag) return
        const p = toPlan(e)
        if (!p) return
        // Close to the row or the column of another turbine, it snaps to it and the guide shows.
        const others = proposal.groups.flatMap((g, gi) => g.positions.filter((_, i) => gi !== drag.group || i !== drag.index))
        const snapped = snapToGuides(p, others)
        setDrag({ ...drag, x: snapped.point[0], y: snapped.point[1], guideX: snapped.guideX, guideY: snapped.guideY, nearest: nearestDistance(snapped.point, others) })
      }}
      onPointerUp={() => {
        if (!drag) return
        const from = proposal.groups[drag.group]?.positions[drag.index]
        const to: [number, number] = [round(drag.x), round(drag.y)]
        if (from && (from[0] !== to[0] || from[1] !== to[1])) onMove?.(drag.group, drag.index, to)
        setDrag(null)
      }}
      onPointerCancel={() => setDrag(null)}
    >
      <rect x={0} y={0} width={L} height={W} strokeWidth={stroke} className="fill-card stroke-muted-foreground" />
      {/* The ridge, and the hips of a roof in three or four slopes. */}
      {roofPlanLines(model).map(([[x1, y1], [x2, y2]], i) => (
        <line key={`ridge-${i}`} x1={x1} y1={y(y1)} x2={x2} y2={y(y2)} strokeWidth={stroke * 0.8} strokeDasharray={`${size * 0.02} ${size * 0.012}`} className="stroke-muted-foreground/70" />
      ))}
      {/* Air inlets on their wall (supply fans by the width of their ring) and heat sources, to judge the layout. */}
      {[...model.openings, ...proposal.inletLouvers, ...(proposal.supplyFans ?? []).map((fan) => ({ id: fan.id, wall: fan.wall, positionM: fan.positionM, widthM: fan.diameterCm / 100, openableFraction: 1 }))]
        .filter((o) => !model.walls[o.wall].partyWall && o.openableFraction > 0)
        .map((o) => {
          const [x1, y1] = pointOnWall(model, o.wall, o.positionM - o.widthM / 2)
          const [x2, y2] = pointOnWall(model, o.wall, o.positionM + o.widthM / 2)
          return <line key={o.id} x1={x1} y1={y(y1)} x2={x2} y2={y(y2)} strokeWidth={stroke * 3.2} strokeLinecap="round" className="stroke-foreground/75" />
        })}
      {model.heatSources.map((h) =>
        h.xM === null || h.yM === null ? null : <rect key={h.id} x={h.xM - radius} y={y(h.yM) - radius} width={2 * radius} height={2 * radius} rx={radius * 0.2} className="fill-warning/85" />,
      )}
      {drag?.guideY != null && <line x1={0} x2={L} y1={y(drag.guideY)} y2={y(drag.guideY)} strokeWidth={stroke * 0.7} strokeDasharray={`${size * 0.012} ${size * 0.008}`} className="pointer-events-none stroke-primary" data-testid="plan-guide" />}
      {drag?.guideX != null && <line y1={0} y2={W} x1={drag.guideX} x2={drag.guideX} strokeWidth={stroke * 0.7} strokeDasharray={`${size * 0.012} ${size * 0.008}`} className="pointer-events-none stroke-primary" data-testid="plan-guide" />}
      {proposal.groups.flatMap((group, gi) =>
        group.positions.map(([px, py], i) => {
          const moving = drag !== null && drag.group === gi && drag.index === i
          const [cx, cy] = moving ? [drag.x, drag.y] : [px, py]
          const dimmed = selectedGroup !== null && selectedGroup !== undefined && proposal.groups.length > 1 && selectedGroup !== gi
          return (
            <circle
              key={`${gi}-${i}`}
              cx={cx}
              cy={y(cy)}
              r={moving ? radius * 1.35 : radius}
              strokeWidth={radius * 0.25}
              role={onMove ? 'button' : undefined}
              tabIndex={onMove ? 0 : undefined}
              aria-label={onMove ? t('planTurbineLabel', { number: i + 1, group: gi + 1, x: f.length(px, 2), y: f.length(py, 2) }) : undefined}
              className={cn('stroke-background outline-none focus-visible:stroke-foreground', dimmed ? 'fill-primary/45' : 'fill-primary', onMove && (moving ? 'cursor-grabbing' : 'cursor-grab'))}
              onFocus={() => onSelectGroup?.(gi)}
              onPointerDown={(e) => {
                onSelectGroup?.(gi)
                if (!onMove) return
                e.preventDefault()
                e.currentTarget.focus()
                svg.current?.setPointerCapture(e.pointerId)
                setDrag({ group: gi, index: i, x: px, y: py, guideX: null, guideY: null })
              }}
              onKeyDown={(e) => {
                if (!onMove) return
                const step = e.shiftKey ? 1 : NUDGE_M
                const deltas: Record<string, [number, number] | undefined> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
                const delta = deltas[e.key]
                if (!delta) return
                e.preventDefault()
                const [nx, ny] = clamp(px + delta[0], py + delta[1])
                onMove(gi, i, [round(nx), round(ny)])
              }}
            />
          )
        }),
      )}
      {fresh?.map((u) => {
        const at = proposal.groups[u.group]?.positions[u.index]
        if (!at || (drag?.group === u.group && drag.index === u.index)) return null
        return <circle key={`fresh-${u.group}-${u.index}`} cx={at[0]} cy={y(at[1])} r={radius * 1.7} strokeWidth={radius * 0.35} className="pointer-events-none fill-none stroke-warning" data-testid="plan-fresh" />
      })}
      {/* While dragging: how far it is from the nearest turbine. */}
      {drag?.nearest != null && (
        <text x={drag.x} y={y(drag.y) - radius * 2.2} fontSize={margin * 0.42} fontWeight={600} textAnchor="middle" strokeWidth={margin * 0.08} paintOrder="stroke" className="pointer-events-none fill-foreground stroke-background tabular-nums" data-testid="plan-distance">
          {f.length(drag.nearest, 2)}
        </text>
      )}
      <g fontSize={margin * 0.62} fontWeight={600} textAnchor="middle" className="pointer-events-none fill-muted-foreground">
        <text x={L / 2} y={W + margin * 0.75}>A</text>
        <text x={L + margin * 0.5} y={W / 2 + margin * 0.2}>B</text>
        <text x={L / 2} y={-margin * 0.28}>C</text>
        <text x={-margin * 0.5} y={W / 2 + margin * 0.2}>D</text>
      </g>
    </svg>
  )
}
