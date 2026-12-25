// Roof seen from above with the position of each turbine. Wall A is at the
// bottom, as in the capture guide. With `onMove`, a turbine can be dragged (or
// nudged with the arrow keys when focused) to another place, and a box drawn
// from a free spot picks several, which then move together. The equipment
// already installed on the roof is drawn in grey where it was placed.

import { useRef, useState } from 'react'
import { cn } from 'cn'
import { useT } from '@yuxi/ui/i18n'
import { nearestDistance, snapToGuides } from '@yuxi/ui/lib/align'
import { existingRoofSpots, isOnRoof, pointOnWall, roofPlanLines } from '@yuxi/ui/lib/geometry'
import { installedFanUse } from '@yuxi/ui/lib/installed-fans'
import type { BuildingModel, ExistingVentilation, Proposal } from '@yuxi/ui/lib/types'
import { useUnits } from '@yuxi/ui/lib/units'
import { hasUnit, sameUnit, shiftWithin, unitsInBox, unitsOf, type PickedUnit, type PlanGroups, type PlanMove, type PlanPoint, type PlanUnit } from './plan-selection'

/** Arrow-key step in metres; Shift moves a whole metre. */
const NUDGE_M = 0.25

/** Pixels the pointer travels before a press becomes a drag. */
const DRAG_START_PX = 4

const ARROWS: Record<string, PlanPoint | undefined> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }

/** What the pointer is doing: carrying turbines, or drawing the box that picks them. Points are in metres. */
type Gesture = { from: PlanPoint; pressedAt: PlanPoint; started: boolean } & (
  | { kind: 'move'; grabbed: PickedUnit; units: PickedUnit[]; shift: PlanPoint; guideX: number | null; guideY: number | null; nearest: number | null }
  | { kind: 'box'; to: PlanPoint; kept: PickedUnit[] }
)

/** The turbine an event happened on. */
function unitAt(target: EventTarget, units: PickedUnit[]): PickedUnit | undefined {
  const id = target instanceof Element ? target.getAttribute('data-unit') : null
  return id === null ? undefined : units.find((u) => `${u.group}-${u.index}` === id)
}

/** What the plan draws: the places of the units, and the air inlets a proposal adds. */
export type PlanContents = PlanGroups & Partial<Pick<Proposal, 'inletLouvers' | 'supplyFans' | 'installedFans'>>

export function RoofPlan({ model, proposal, existing, unitLabel, selectedGroup, onSelectGroup, onMove, picked = [], onPick, fresh, className }: {
  model: BuildingModel
  proposal: PlanContents
  /** Installed ventilation to draw; by default the model's. */
  existing?: ExistingVentilation[]
  /** Names a unit that can be moved; by default, a turbine of the proposal. */
  unitLabel?: (unit: PickedUnit) => string
  /** Group whose turbines are emphasized. */
  selectedGroup?: number | null
  onSelectGroup?: (group: number) => void
  /** Called with the new places when one turbine, or the picked ones together, are dropped or nudged. */
  onMove?: (moves: PlanMove[]) => void
  /** Turbines that move together. */
  picked?: PickedUnit[]
  onPick?: (units: PickedUnit[]) => void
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
  const [gesture, setGesture] = useState<Gesture | null>(null)
  // SVG y grows downwards: flipped so wall A is at the bottom.
  const y = (v: number) => W - v

  const units = unitsOf(proposal)
  const edge = Math.min(0.4, L / 4, W / 4)
  const drag = gesture?.kind === 'move' && gesture.started ? gesture : null
  const box = gesture?.kind === 'box' && gesture.started ? gesture : null
  /** The picked ones and, while the box is drawn, those it holds so far. */
  const chosen = gesture?.kind === 'box' ? withBox(gesture) : picked

  function withBox({ kept, from, to, started }: Extract<Gesture, { kind: 'box' }>): PickedUnit[] {
    return started ? [...kept, ...unitsInBox(units, from, to).filter((u) => !hasUnit(kept, u))] : kept
  }
  const toPlan = (e: React.PointerEvent): PlanPoint | null => {
    const matrix = svg.current?.getScreenCTM()
    if (!matrix) return null
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
    return [p.x, W - p.y]
  }
  const round = (v: number) => Math.round(v * 100) / 100
  const shifted = (at: PlanPoint, shift: PlanPoint): PlanPoint => [round(at[0] + shift[0]), round(at[1] + shift[1])]
  const othersThan = (moving: PlanUnit[]) => units.filter((u) => !hasUnit(moving, u)).map((u) => u.at)
  /** What moves with a turbine: the picked ones if it is one of them, or itself alone. */
  const movingWith = (unit: PickedUnit) => (hasUnit(picked, unit) ? picked : [unit])
  const toggle = (unit: PickedUnit) => onPick?.(hasUnit(picked, unit) ? picked.filter((u) => !sameUnit(u, unit)) : [...picked, unit])

  const moveBy = (moving: PickedUnit[], shift: PlanPoint) => {
    const moves = moving.map((u) => ({ group: u.group, index: u.index, position: shifted(u.at, shift) }))
    if (!moves.some((m, i) => m.position[0] !== moving[i]!.at[0] || m.position[1] !== moving[i]!.at[1])) return
    onMove?.(moves)
    // They stay picked where they are now.
    if (moving.every((u) => hasUnit(picked, u))) onPick?.(moves.map(({ position, ...unit }) => ({ ...unit, at: position })))
  }

  const press = (e: React.PointerEvent) => {
    const unit = unitAt(e.target, units)
    if (unit) onSelectGroup?.(unit.group)
    const from = toPlan(e)
    if (!onMove || e.button !== 0 || !from) return
    e.preventDefault()
    const adding = e.shiftKey || e.ctrlKey || e.metaKey
    const start = { from, pressedAt: [e.clientX, e.clientY] as PlanPoint, started: false }
    if (unit) {
      // The keys act on the picked ones as a whole, or on the one pressed.
      const several = onPick !== undefined && (adding || hasUnit(picked, unit))
      ;(several ? svg.current : (e.target as SVGElement))?.focus()
      if (adding && onPick) return toggle(unit)
      if (!hasUnit(picked, unit) && picked.length > 0) onPick?.([])
      setGesture({ ...start, kind: 'move', grabbed: unit, units: movingWith(unit), shift: [0, 0], guideX: null, guideY: null, nearest: null })
    } else {
      if (!onPick) return
      // The arrow keys and Escape act on what the box picks.
      svg.current?.focus()
      setGesture({ ...start, kind: 'box', to: from, kept: adding ? picked : [] })
    }
    svg.current?.setPointerCapture(e.pointerId)
  }
  const follow = (e: React.PointerEvent) => {
    const p = gesture && toPlan(e)
    if (!p) return
    if (!gesture.started && Math.hypot(e.clientX - gesture.pressedAt[0], e.clientY - gesture.pressedAt[1]) < DRAG_START_PX) return
    if (gesture.kind === 'box') return setGesture({ ...gesture, started: true, to: p })
    const { grabbed, from } = gesture
    const moving = gesture.units.map((u) => u.at)
    const others = othersThan(gesture.units)
    const free = shiftWithin(moving, [p[0] - from[0], p[1] - from[1]], edge, [L, W])
    // Close to the row or the column of another turbine, the one held snaps to it and the guide shows.
    const snapped = snapToGuides([grabbed.at[0] + free[0], grabbed.at[1] + free[1]], others)
    const shift = shiftWithin(moving, [snapped.point[0] - grabbed.at[0], snapped.point[1] - grabbed.at[1]], edge, [L, W])
    const distances = moving.flatMap((at) => nearestDistance([at[0] + shift[0], at[1] + shift[1]], others) ?? [])
    setGesture({ ...gesture, started: true, shift, guideX: snapped.guideX, guideY: snapped.guideY, nearest: distances.length > 0 ? Math.min(...distances) : null })
  }
  const release = () => {
    if (drag) moveBy(drag.units, drag.shift)
    if (gesture?.kind === 'box') {
      const inside = withBox(gesture)
      onPick?.(inside)
      const group = inside[0]?.group
      if (group !== undefined && inside.every((u) => u.group === group)) onSelectGroup?.(group)
    }
    setGesture(null)
  }
  const pressKey = (e: React.KeyboardEvent) => {
    if (!onMove) return
    if (e.key === 'Escape' && (gesture || picked.length > 0)) {
      e.preventDefault()
      if (gesture) setGesture(null)
      else onPick?.([])
      return
    }
    const unit = unitAt(e.target, units)
    if (e.key === ' ' && unit && onPick) {
      e.preventDefault()
      return toggle(unit)
    }
    const arrow = ARROWS[e.key]
    const moving = unit ? movingWith(unit) : picked
    if (!arrow || moving.length === 0) return
    e.preventDefault()
    const step = e.shiftKey ? 1 : NUDGE_M
    moveBy(moving, shiftWithin(moving.map((u) => u.at), [arrow[0] * step, arrow[1] * step], edge, [L, W]))
  }

  return (
    <svg
      ref={svg}
      viewBox={`${-margin} ${-margin} ${L + 2 * margin} ${W + 2 * margin}`}
      role="group"
      aria-label={t('planLabel')}
      data-testid="roof-plan"
      tabIndex={onMove && onPick ? -1 : undefined}
      className={cn('size-full touch-none outline-none select-none', onMove && onPick && 'cursor-crosshair', className)}
      onPointerDown={press}
      onPointerMove={follow}
      onPointerUp={release}
      onPointerCancel={() => setGesture(null)}
      onKeyDown={pressKey}
    >
      <rect x={0} y={0} width={L} height={W} strokeWidth={stroke} className="fill-card stroke-muted-foreground" />
      {/* The ridge, and the hips of a roof in three or four slopes. */}
      {roofPlanLines(model).map(([[x1, y1], [x2, y2]], i) => (
        <line key={`ridge-${i}`} x1={x1} y1={y(y1)} x2={x2} y2={y(y2)} strokeWidth={stroke * 0.8} strokeDasharray={`${size * 0.02} ${size * 0.012}`} className="stroke-muted-foreground/70" />
      ))}
      {/* Air inlets on their wall (supply fans by the width of their ring) and heat sources, to judge the layout. */}
      {[...model.openings, ...(proposal.inletLouvers ?? []), ...(proposal.supplyFans ?? []).map((fan) => ({ id: fan.id, wall: fan.wall, positionM: fan.positionM, widthM: fan.diameterCm / 100, openableFraction: 1 }))]
        .filter((o) => !model.walls[o.wall].partyWall && o.openableFraction > 0)
        .map((o) => {
          const [x1, y1] = pointOnWall(model, o.wall, o.positionM - o.widthM / 2)
          const [x2, y2] = pointOnWall(model, o.wall, o.positionM + o.widthM / 2)
          return <line key={o.id} x1={x1} y1={y(y1)} x2={x2} y2={y(y2)} strokeWidth={stroke * 3.2} strokeLinecap="round" className="stroke-foreground/75" />
        })}
      {model.heatSources.map((h) =>
        h.xM === null || h.yM === null ? null : <rect key={h.id} x={h.xM - radius} y={y(h.yM) - radius} width={2 * radius} height={2 * radius} rx={radius * 0.2} className="fill-warning/85" />,
      )}
      {/* One nobody placed is left out: a guess would pass for its place. */}
      {(existing ?? model.existingVentilation)
        .filter((v) => isOnRoof(v) && (v.roofSpots?.length ?? 0) > 0)
        .flatMap((v) =>
          existingRoofSpots(model, v).map(([ex, ey], i) => (
            <g key={`${v.id}-${i}`}>
              <circle cx={ex} cy={y(ey)} r={radius * 0.9} strokeWidth={radius * 0.25} strokeDasharray={`${radius * 0.5} ${radius * 0.3}`} className="fill-muted-foreground/30 stroke-muted-foreground" data-testid="plan-existing">
                <title>{v.id}</title>
              </circle>
              {installedFanUse(v, proposal.installedFans) === 'suspended' && (
                <path d={`M${ex - radius} ${y(ey - radius)}l${2 * radius} ${-2 * radius}m0 ${2 * radius}l${-2 * radius} ${-2 * radius}`} strokeWidth={radius * 0.3} className="stroke-destructive" />
              )}
            </g>
          )),
        )}
      {drag?.guideY != null && <line x1={0} x2={L} y1={y(drag.guideY)} y2={y(drag.guideY)} strokeWidth={stroke * 0.7} strokeDasharray={`${size * 0.012} ${size * 0.008}`} className="pointer-events-none stroke-primary" data-testid="plan-guide" />}
      {drag?.guideX != null && <line y1={0} y2={W} x1={drag.guideX} x2={drag.guideX} strokeWidth={stroke * 0.7} strokeDasharray={`${size * 0.012} ${size * 0.008}`} className="pointer-events-none stroke-primary" data-testid="plan-guide" />}
      {units.map((unit) => {
        const { group: gi, index: i, at } = unit
        const moving = drag !== null && hasUnit(drag.units, unit)
        const held = moving && sameUnit(drag.grabbed, unit)
        const inPick = hasUnit(chosen, unit)
        const [cx, cy] = moving ? [at[0] + drag.shift[0], at[1] + drag.shift[1]] : at
        const dimmed = !inPick && selectedGroup !== null && selectedGroup !== undefined && proposal.groups.length > 1 && selectedGroup !== gi
        return (
          <circle
            key={`${gi}-${i}`}
            data-unit={`${gi}-${i}`}
            cx={cx}
            cy={y(cy)}
            r={held ? radius * 1.35 : inPick ? radius * 1.15 : radius}
            strokeWidth={radius * (inPick ? 0.35 : 0.25)}
            role={onMove ? 'button' : undefined}
            tabIndex={onMove ? 0 : undefined}
            aria-pressed={onMove && onPick ? inPick : undefined}
            aria-label={onMove ? (unitLabel?.(unit) ?? t('planTurbineLabel', { number: i + 1, group: gi + 1, x: f.length(at[0], 2), y: f.length(at[1], 2) })) : undefined}
            className={cn('outline-none focus-visible:stroke-foreground', inPick ? 'stroke-foreground focus-visible:fill-foreground' : 'stroke-background', dimmed ? 'fill-primary/45' : 'fill-primary', onMove && (moving ? 'cursor-grabbing' : 'cursor-grab'))}
            onFocus={() => onSelectGroup?.(gi)}
          />
        )
      })}
      {fresh?.map((u) => {
        const at = proposal.groups[u.group]?.positions[u.index]
        if (!at || (drag && hasUnit(drag.units, u))) return null
        return <circle key={`fresh-${u.group}-${u.index}`} cx={at[0]} cy={y(at[1])} r={radius * 1.7} strokeWidth={radius * 0.35} className="pointer-events-none fill-none stroke-warning" data-testid="plan-fresh" />
      })}
      {box && (
        <rect
          x={Math.min(box.from[0], box.to[0])}
          y={y(Math.max(box.from[1], box.to[1]))}
          width={Math.abs(box.to[0] - box.from[0])}
          height={Math.abs(box.to[1] - box.from[1])}
          strokeWidth={stroke * 0.7}
          strokeDasharray={`${size * 0.012} ${size * 0.008}`}
          className="pointer-events-none fill-primary/10 stroke-primary"
          data-testid="plan-box"
        />
      )}
      {/* While dragging: how far what moves is from the nearest turbine. */}
      {drag?.nearest != null && (
        <text x={drag.grabbed.at[0] + drag.shift[0]} y={y(drag.grabbed.at[1] + drag.shift[1]) - radius * 2.2} fontSize={margin * 0.42} fontWeight={600} textAnchor="middle" strokeWidth={margin * 0.08} paintOrder="stroke" className="pointer-events-none fill-foreground stroke-background tabular-nums" data-testid="plan-distance">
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
