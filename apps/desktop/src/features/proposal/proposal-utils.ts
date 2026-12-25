// Pure helpers of the proposal editor: titles, bases, costs and defaults.
// Prices and catalog rules live in the core; these mirror only what the UI
// needs to show a draft before it is saved.

import { fanHeightRange, WALLS, wallLength } from '@yuxi/ui/lib/geometry'
import type { BuildingModel, Catalog, FanModel, Opening, Proposal, RoofCoating, RoofCoatingUse, RoofMaterial, SupplyFan, TurbineBase, TurbineGroup, TurbineModel } from '@yuxi/ui/lib/types'
import { roofArea } from '@/lib/proposals'

export const MAX_TURBINES = 150
const DEFAULT_NECK_HEIGHT_M = 0.3
const DEFAULT_THROAT_CM = 50
/** A 24" industrial wall fan: the unit offered until the advisor picks another. */
export const DEFAULT_SUPPLY_FAN = { diameterCm: 60, flowM3h: 8000, heightM: 2.5 }

export function turbineOf(catalog: Catalog | null, modelId: string): TurbineModel | null {
  return catalog?.turbines.find((x) => x.id === modelId) ?? null
}

export function throatOf(catalog: Catalog | null, modelId: string): number {
  return turbineOf(catalog, modelId)?.throatCm ?? DEFAULT_THROAT_CM
}

export function fanOf(catalog: Catalog | null, modelId: string | null | undefined): FanModel | null {
  return modelId ? (catalog?.fans.find((x) => x.id === modelId) ?? null) : null
}

export function coatingOf(catalog: Catalog | null, coatingId: string | undefined): RoofCoating | null {
  return catalog?.coatings.find((x) => x.id === coatingId) ?? null
}

/** Roof area the proposal paints. */
export function coatedArea(model: BuildingModel, coating: RoofCoatingUse): number {
  return roofArea(model) * Math.min(Math.max(coating.coverage, 0), 1)
}

/**
 * "6 × Yuxi 24 + 4 supply fans + Thermal roof paint": the title of a proposal the
 * user has not named. Empty when it has nothing yet. `fans` words the supply fans.
 */
export function composedTitle(proposal: Pick<Proposal, 'groups'> & Partial<Pick<Proposal, 'roofCoating' | 'supplyFans'>>, catalog: Catalog | null, fans?: (count: number) => string): string {
  const parts = proposal.groups.filter((g) => g.quantity > 0).map((g) => `${g.quantity} × ${turbineOf(catalog, g.modelId)?.name ?? g.modelId}`)
  const fanCount = proposal.supplyFans?.length ?? 0
  if (fanCount > 0 && fans) parts.push(fans(fanCount))
  if (proposal.roofCoating) parts.push(coatingOf(catalog, proposal.roofCoating.coatingId)?.name ?? proposal.roofCoating.coatingId)
  return parts.join(' + ')
}

/** What to call a proposal: its own title, else what it is made of, else `fallback`. */
export function proposalTitle(proposal: Proposal, catalog: Catalog | null, fallback: string, fans?: (count: number) => string): string {
  return proposal.title.trim() || composedTitle(proposal, catalog, fans) || fallback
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

export interface ProposalCost {
  rows: CostRow[]
  /** Labour of what is installed; null when the proposal is quoted without it. */
  labor: { rows: CostRow[]; /** Products without a labour price: they are not in the total. */ missing: string[]; total: number | null } | null
  equipment: number | null
  /** Equipment and labour; null while any price is missing. */
  total: number | null
}

const sum = (rows: CostRow[]): number | null => rows.reduce<number | null>((total, row) => (total === null || row.subtotal === null ? null : total + row.subtotal), 0)

/**
 * Turbines, bases and the coating with catalog prices, the supply fans at the
 * price the advisor quoted and, if the proposal has it, the labour. Follows the
 * core's `proposal_cost`: installing a turbine covers its base.
 * `fanName` words one kind of supply fan (by its flow).
 */
export function proposalCost(proposal: Proposal, catalog: Catalog | null, model: BuildingModel, baseFallback: string, fanName: (flowM3h: number) => string): ProposalCost {
  const rows: CostRow[] = []
  const labor = { rows: [] as CostRow[], missing: [] as string[] }
  const addLabor = (name: string, quantity: number, included: boolean, unitPrice: number | null, perArea = false) => {
    if (!included) return void (labor.missing.includes(name) || labor.missing.push(name))
    const same = labor.rows.find((r) => r.name === name && r.unitPrice === unitPrice)
    const total = quantity + (same?.quantity ?? 0)
    const row: CostRow = { name, quantity: total, perArea, unitPrice, subtotal: unitPrice === null ? null : unitPrice * total }
    if (same) Object.assign(same, row)
    else labor.rows.push(row)
  }
  for (const group of proposal.groups) {
    if (group.quantity <= 0) continue
    const turbine = turbineOf(catalog, group.modelId)
    const base = baseOf(catalog, model, group)
    for (const [name, unitPrice] of [[turbine?.name ?? group.modelId, turbine?.price ?? null], [base?.name ?? baseFallback, base?.price ?? null]] as [string, number | null][]) {
      rows.push({ name, quantity: group.quantity, unitPrice, subtotal: unitPrice === null ? null : unitPrice * group.quantity })
    }
    addLabor(turbine?.name ?? group.modelId, group.quantity, !!turbine?.includesLabor, turbine?.laborPrice ?? null)
  }
  if (proposal.roofCoating) {
    const coating = coatingOf(catalog, proposal.roofCoating.coatingId)
    const area = coatedArea(model, proposal.roofCoating)
    const unitPrice = coating?.pricePerM2 ?? null
    const name = coating?.name ?? proposal.roofCoating.coatingId
    rows.push({ name, quantity: area, perArea: true, unitPrice, subtotal: unitPrice === null ? null : unitPrice * area })
    addLabor(name, area, !!coating?.includesLabor, coating?.laborPricePerM2 ?? null, true)
  }
  // One row per kind of fan: the same catalog model, or the same flow and quoted price.
  const kinds = new Map<string, { name: string; price: number | null; count: number }>()
  for (const fan of proposal.supplyFans) {
    const model = fanOf(catalog, fan.modelId)
    const key = model ? `model|${model.id}` : `${fan.flowM3h}|${fan.price}`
    const kind = kinds.get(key) ?? { name: model?.name ?? fanName(fan.flowM3h), price: model ? model.price : fan.price, count: 0 }
    kind.count++
    kinds.set(key, kind)
    addLabor(kind.name, 1, model ? model.includesLabor : fan.laborPrice !== null, model ? model.laborPrice : fan.laborPrice)
  }
  for (const kind of kinds.values()) {
    rows.push({ name: kind.name, quantity: kind.count, unitPrice: kind.price, subtotal: kind.price === null ? null : kind.price * kind.count })
  }
  const equipment = sum(rows)
  const laborTotal = sum(labor.rows)
  if (!proposal.includesLabor) return { rows, labor: null, equipment, total: equipment }
  return { rows, labor: { ...labor, total: laborTotal }, equipment, total: equipment === null || laborTotal === null ? null : equipment + laborTotal }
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

/** First free supply-fan id (I1, I2…), clear of the openings and louvers too. */
function nextFanId(model: BuildingModel, proposal: Proposal): string {
  const taken = new Set([...model.openings, ...proposal.inletLouvers, ...proposal.supplyFans].map((x) => x.id))
  let n = 1
  while (taken.has(`I${n}`)) n++
  return `I${n}`
}

/** Highest centre a fan of `diameterCm` can take: under the eave, or the ceiling when there is one. */
export function maxFanHeight(model: BuildingModel, diameterCm: number): number {
  return fanHeightRange(model, diameterCm)[1]
}

/** A supply fan like the last one (or the usual 24" unit) in the middle of the first wall that is not a party wall; null when every wall is one. */
export function newSupplyFan(model: BuildingModel, proposal: Proposal): SupplyFan | null {
  const wall = WALLS.find((id) => !model.walls[id].partyWall)
  if (!wall) return null
  const like = proposal.supplyFans.at(-1)
  const diameterCm = like?.diameterCm ?? DEFAULT_SUPPLY_FAN.diameterCm
  return {
    id: nextFanId(model, proposal),
    wall,
    positionM: Math.round((wallLength(model, wall) / 2) * 100) / 100,
    heightM: Math.min(like?.heightM ?? DEFAULT_SUPPLY_FAN.heightM, maxFanHeight(model, diameterCm)),
    diameterCm,
    flowM3h: like?.flowM3h ?? DEFAULT_SUPPLY_FAN.flowM3h,
    price: like?.price ?? null,
    laborPrice: like?.laborPrice ?? null,
    modelId: like?.modelId ?? null,
  }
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
