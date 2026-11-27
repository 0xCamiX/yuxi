// Pure helpers of the proposal editor: titles, bases, costs and defaults.
// Prices and catalog rules live in the core; these mirror only what the UI
// needs to show a draft before it is saved.

import { WALLS, wallLength } from '@yuxi/ui/lib/geometry'
import type { BuildingModel, Catalog, Opening, Proposal, RoofCoating, RoofCoatingUse, RoofMaterial, TurbineBase, TurbineGroup, TurbineModel } from '@yuxi/ui/lib/types'
import { roofArea } from '@/lib/proposals'

export const MAX_TURBINES = 150
const DEFAULT_NECK_HEIGHT_M = 0.3
const DEFAULT_THROAT_CM = 50

export function turbineOf(catalog: Catalog | null, modelId: string): TurbineModel | null {
  return catalog?.turbines.find((x) => x.id === modelId) ?? null
}

export function throatOf(catalog: Catalog | null, modelId: string): number {
  return turbineOf(catalog, modelId)?.throatCm ?? DEFAULT_THROAT_CM
}

export function coatingOf(catalog: Catalog | null, coatingId: string | undefined): RoofCoating | null {
  return catalog?.coatings.find((x) => x.id === coatingId) ?? null
}

/** Roof area the proposal paints. */
export function coatedArea(model: BuildingModel, coating: RoofCoatingUse): number {
  return roofArea(model) * Math.min(Math.max(coating.coverage, 0), 1)
}

/** "6 × Yuxi 24 + 2 × Yuxi 16 + Thermal roof paint": the title of a proposal the user has not named. Empty when it has nothing yet. */
export function composedTitle(proposal: Pick<Proposal, 'groups'> & Partial<Pick<Proposal, 'roofCoating'>>, catalog: Catalog | null): string {
  const parts = proposal.groups.filter((g) => g.quantity > 0).map((g) => `${g.quantity} × ${turbineOf(catalog, g.modelId)?.name ?? g.modelId}`)
  if (proposal.roofCoating) parts.push(coatingOf(catalog, proposal.roofCoating.coatingId)?.name ?? proposal.roofCoating.coatingId)
  return parts.join(' + ')
}

/** What to call a proposal: its own title, else what it is made of, else `fallback`. */
export function proposalTitle(proposal: Proposal, catalog: Catalog | null, fallback: string): string {
  return proposal.title.trim() || composedTitle(proposal, catalog) || fallback
}

/** Base the core picks when the group does not name one: by roof material, exact throat first. */
export function automaticBase(catalog: Catalog | null, material: RoofMaterial, throatCm: number): TurbineBase | null {
  const fits = (catalog?.bases ?? []).filter((b) => b.active && b.roofMaterials.includes(material))
  return fits.find((b) => b.throatCm !== null && Math.abs(b.throatCm - throatCm) < 0.5) ?? fits.find((b) => b.throatCm === null) ?? null
}

export function baseOf(catalog: Catalog | null, model: BuildingModel, group: TurbineGroup): TurbineBase | null {
  const chosen = group.baseId ? catalog?.bases.find((b) => b.id === group.baseId) : null
  return chosen ?? automaticBase(catalog, model.roof.material, throatOf(catalog, group.modelId))
}

export interface CostRow {
  name: string
  /** Units, or square metres for a coating (`perArea`). */
  quantity: number
  perArea?: boolean
  /** Null while the catalog has no price. */
  unitPrice: number | null
  subtotal: number | null
}

/** Turbines, bases and the coating with catalog prices. The total is null while any price is missing. */
export function proposalCost(proposal: Proposal, catalog: Catalog | null, model: BuildingModel, baseFallback: string): { rows: CostRow[]; total: number | null } {
  const rows: CostRow[] = []
  let total: number | null = 0
  for (const group of proposal.groups) {
    if (group.quantity <= 0) continue
    const turbine = turbineOf(catalog, group.modelId)
    const base = baseOf(catalog, model, group)
    for (const [name, unitPrice] of [[turbine?.name ?? group.modelId, turbine?.price ?? null], [base?.name ?? baseFallback, base?.price ?? null]] as [string, number | null][]) {
      const subtotal = unitPrice === null ? null : unitPrice * group.quantity
      rows.push({ name, quantity: group.quantity, unitPrice, subtotal })
      total = total === null || subtotal === null ? null : total + subtotal
    }
  }
  if (proposal.roofCoating) {
    const coating = coatingOf(catalog, proposal.roofCoating.coatingId)
    const area = coatedArea(model, proposal.roofCoating)
    const unitPrice = coating?.pricePerM2 ?? null
    const subtotal = unitPrice === null ? null : unitPrice * area
    rows.push({ name: coating?.name ?? proposal.roofCoating.coatingId, quantity: area, perArea: true, unitPrice, subtotal })
    total = total === null || subtotal === null ? null : total + subtotal
  }
  return { rows, total }
}

/** Whether the open proposal carries this alternative: same models and quantities, same number of louvers. */
export function matchesAlternative(proposal: Proposal | null, alternative: Proposal): boolean {
  return (
    !!proposal &&
    proposal.groups.length === alternative.groups.length &&
    proposal.groups.every((g, i) => g.modelId === alternative.groups[i].modelId && g.quantity === alternative.groups[i].quantity) &&
    proposal.inletLouvers.length === alternative.inletLouvers.length
  )
}

export function newGroup(proposal: Proposal | null, catalog: Catalog | null): TurbineGroup | null {
  const turbine = catalog?.turbines.find((x) => x.active)
  if (!turbine) return null
  return { modelId: turbine.id, quantity: 1, neckHeightM: proposal?.groups[0]?.neckHeightM ?? DEFAULT_NECK_HEIGHT_M, strategy: 'ridge', positions: [], baseId: null }
}

/** A low louver centred on the first wall that is not a party wall; null when every wall is one. */
export function newLouver(model: BuildingModel, proposal: Proposal): Opening | null {
  const wall = WALLS.find((id) => !model.walls[id].partyWall)
  if (!wall) return null
  const taken = new Set([...model.openings, ...proposal.inletLouvers].map((o) => o.id))
  let n = 1
  while (taken.has(`L${n}`)) n++
  const like = proposal.inletLouvers[0]
  return {
    id: `L${n}`,
    kind: 'louver',
    wall,
    positionM: Math.round((wallLength(model, wall) / 2) * 100) / 100,
    widthM: like?.widthM ?? 1,
    heightM: like?.heightM ?? 0.5,
    sillHeightM: like?.sillHeightM ?? 0.4,
    openableFraction: like?.openableFraction ?? 1,
    insectScreen: false,
    securityBars: false,
    confidence: 1,
    photos: [],
    origin: 'advisor',
    note: '',
    pendingFields: [],
  }
}
