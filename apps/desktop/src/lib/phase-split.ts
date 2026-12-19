// A proposal in two phases, as the editor handles it: phase 1 is its own
// proposal, phase 2 is what the complete proposal adds to it, and the complete
// proposal is always phase 1 plus phase 2. Matching follows the core
// (engine/phases.rs): two units closer than SAME_SPOT_M are the same unit.

import type { Opening, Proposal, SupplyFan, TurbineGroup } from '@yuxi/ui/lib/types'

const SAME_SPOT_M = 0.25

/** Which of `all` are not matched, one to one, by a unit of `taken`. */
function unmatched<T>(all: T[], taken: T[], same: (a: T, b: T) => boolean): boolean[] {
  const used = taken.map(() => false)
  return all.map((unit) => {
    const i = taken.findIndex((t, k) => !used[k] && same(unit, t))
    if (i < 0) return true
    used[i] = true
    return false
  })
}

type Unit = { model: string; at: [number, number] }
const unitsOf = (p: Proposal): Unit[] => p.groups.flatMap((g) => g.positions.map((at) => ({ model: g.modelId, at })))
const sameUnit = (a: Unit, b: Unit) => a.model === b.model && Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) < SAME_SPOT_M
const sameFan = (a: SupplyFan, b: SupplyFan) => a.wall === b.wall && Math.abs(a.positionM - b.positionM) < SAME_SPOT_M && Math.abs(a.heightM - b.heightM) < SAME_SPOT_M
const sameLouver = (a: Opening, b: Opening) => a.wall === b.wall && Math.abs(a.positionM - b.positionM) < SAME_SPOT_M
const coverage = (p: Proposal) => Math.min(Math.max(p.roofCoating?.coverage ?? 0, 0), 1)

/** Phase 2: what `complete` adds to `first`, keeping the complete proposal's id, title and note. */
export function secondPhase(first: Proposal, complete: Proposal): Proposal {
  const rest = unmatched(unitsOf(complete), unitsOf(first), sameUnit)
  const groups: TurbineGroup[] = []
  let offset = 0
  for (const group of complete.groups) {
    const positions = group.positions.filter((_, i) => rest[offset + i])
    offset += group.positions.length
    if (positions.length > 0) groups.push({ ...structuredClone(group), quantity: positions.length, positions })
  }
  const fans = unmatched(complete.supplyFans, first.supplyFans, sameFan)
  const louvers = unmatched(complete.inletLouvers, first.inletLouvers, sameLouver)
  const paint = coverage(complete) - coverage(first)
  return {
    ...structuredClone(complete),
    phase: null,
    groups,
    supplyFans: complete.supplyFans.filter((_, i) => fans[i]).map((f) => structuredClone(f)),
    inletLouvers: complete.inletLouvers.filter((_, i) => louvers[i]).map((o) => structuredClone(o)),
    roofCoating: complete.roofCoating && paint > 1e-6 ? { coatingId: complete.roofCoating.coatingId, coverage: paint } : null,
  }
}

const groupKey = (g: TurbineGroup) => `${g.modelId}|${g.neckHeightM}|${g.baseId ?? ''}`

/**
 * The complete proposal: phase 1 plus phase 2. Groups come in phase 2's order
 * (so its group numbers stay put while it is edited), each with the units of
 * phase 1 of the same kind before its own; groups only phase 1 has follow.
 */
export function joinPhases(first: Proposal, second: Proposal): Pick<Proposal, 'groups' | 'supplyFans' | 'inletLouvers' | 'roofCoating'> {
  const used = new Set<number>()
  const groups: TurbineGroup[] = second.groups.map((g) => {
    const i = first.groups.findIndex((f, k) => !used.has(k) && groupKey(f) === groupKey(g))
    const own = i >= 0 ? (used.add(i), first.groups[i]!.positions) : []
    const positions = [...own.map((p) => [p[0], p[1]] as [number, number]), ...g.positions.map((p) => [p[0], p[1]] as [number, number])]
    // The group keeps phase 2's strategy, so phase 2 shows how its own units were laid out.
    return { ...structuredClone(g), quantity: positions.length, positions }
  })
  first.groups.forEach((g, k) => {
    if (!used.has(k)) groups.push(structuredClone(g))
  })
  // Fan and louver ids stay unique across both phases.
  const unique = <T extends { id: string }>(items: T[]) => {
    const seen = new Set<string>()
    return items.map((item) => {
      let id = item.id
      for (let n = 1; seen.has(id); n++) id = `${item.id}-${n}`
      seen.add(id)
      return { ...structuredClone(item), id }
    })
  }
  const paint = Math.min(coverage(first) + coverage(second), 1)
  const coating = second.roofCoating ?? first.roofCoating
  return {
    groups,
    supplyFans: unique([...first.supplyFans, ...second.supplyFans]),
    inletLouvers: unique([...first.inletLouvers, ...second.inletLouvers]),
    roofCoating: coating && paint > 1e-6 ? { coatingId: coating.coatingId, coverage: paint } : null,
  }
}

/** Every turbine of a proposal, for a later phase to keep clear of. */
export const turbinePositions = (p: Proposal): [number, number][] => p.groups.flatMap((g) => g.positions)
