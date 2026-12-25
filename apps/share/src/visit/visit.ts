// What the advisor writes at the building, and how it becomes a Yuxi project.
// A visit may have anything missing: the answers are kept as they were given,
// and only `toProject` and `toModel` decide what to assume, marking it so the
// app asks for it.

import { translate } from '@yuxi/ui/i18n'
import type {
  BuildingModel, CeilingConnection, Client, ColorTone, ExistingVentilation, ExistingVentKind, HeatSource, Locale, Opening, OpeningKind, PendingField, Project, Question, RidgeAxis, RoofMaterial, RoofShape, Shelter, Terrain, UseType,
  WallId, WallMaterial,
} from '@yuxi/ui/lib/types'
import { createFormatter, METRIC } from '@yuxi/ui/lib/units'

export const WALL_IDS: WallId[] = ['A', 'B', 'C', 'D']

export interface VisitOpening {
  key: string
  kind: OpeningKind
  wall: WallId | null
  quantity: number
  widthM: number | null
  heightM: number | null
  sillHeightM: number | null
  positionM: number | null
  openPct: number | null
  insectScreen: boolean
  securityBars: boolean
}

export interface VisitHeat {
  key: string
  description: string
  quantity: number
  /** Watts, as nameplates give them. */
  powerW: number | null
  surfaceTempC: number | null
  lengthM: number | null
  widthM: number | null
  heightM: number | null
  xM: number | null
  yM: number | null
}

export interface VisitVent {
  key: string
  kind: ExistingVentKind
  quantity: number
  works: boolean
  throatCm: number | null
  areaM2: number | null
  flowM3h: number | null
  diameterCm: number | null
  place: WallId | 'roof' | null
}

/** A picture of a thermal camera and the point of the building it shows. Its files are in the photo store, under `key`. */
export interface VisitThermal {
  key: string
  name: string
  ext: string
  hash: string
  width: number
  height: number
  place: string
  tempC: number | null
}

/** Yuxi takes 40 photos per project: this leaves room for the ones of the guide. */
export const MAX_THERMAL = 20

export type PhotoMark = 'taken' | 'skipped'

export interface Visit {
  /** Also the id of the project it becomes: importing the same visit again offers to replace it. */
  id: string
  date: string
  visitor: string
  name: string
  client: Client
  city: string
  address: string
  mapsUrl: string
  lat: number | null
  lon: number | null
  altitudeM: number | null
  terrain: Terrain | null
  shelter: Shelter | null
  use: UseType | null
  people: number | null
  schedule: string
  indoorTempC: number | null
  outdoorTempC: number | null
  maxIndoorTempC: number | null
  lengthM: number | null
  widthM: number | null
  eaveHeightM: number | null
  ridgeHeightM: number | null
  azimuthDeg: number | null
  referenceDescription: string
  referenceLengthM: number | null
  roof: {
    shape: RoofShape | null
    ridgeAxis: RidgeAxis | null
    material: RoofMaterial | null
    tone: ColorTone | null
    insulated: boolean
    topTempC: number | null
    undersideTempC: number | null
  }
  ceiling: { exists: boolean | null; heightM: number | null; connection: CeilingConnection; grilleAreaM2: number | null }
  walls: Record<WallId, { partyWall: boolean; material: WallMaterial | null }>
  openings: VisitOpening[]
  heat: VisitHeat[]
  vents: VisitVent[]
  thermal: VisitThermal[]
  /** Lists the advisor says are empty, which is not the same as not looked at. */
  none: { openings: boolean; heat: boolean; vents: boolean }
  photos: Record<string, PhotoMark>
  consent: { granted: boolean; by: string; method: string }
  notes: string
}

export const newKey = () => crypto.randomUUID()

export function emptyVisit(id: string, date: string, visitor = ''): Visit {
  const wall = () => ({ partyWall: false, material: null })
  return {
    id, date, visitor, name: '', client: { name: '', contact: '', phone: '', email: '' },
    city: '', address: '', mapsUrl: '', lat: null, lon: null, altitudeM: null, terrain: null, shelter: null,
    use: null, people: null, schedule: '', indoorTempC: null, outdoorTempC: null, maxIndoorTempC: null,
    lengthM: null, widthM: null, eaveHeightM: null, ridgeHeightM: null, azimuthDeg: null, referenceDescription: '', referenceLengthM: null,
    roof: { shape: null, ridgeAxis: null, material: null, tone: null, insulated: false, topTempC: null, undersideTempC: null },
    ceiling: { exists: null, heightM: null, connection: 'none', grilleAreaM2: null },
    walls: { A: wall(), B: wall(), C: wall(), D: wall() },
    openings: [], heat: [], vents: [], thermal: [], none: { openings: false, heat: false, vents: false },
    photos: {}, consent: { granted: false, by: '', method: '' }, notes: '',
  }
}

export const emptyOpening = (kind: OpeningKind): VisitOpening => ({ key: newKey(), kind, wall: null, quantity: 1, widthM: null, heightM: null, sillHeightM: kind === 'door' || kind === 'gate' ? 0 : null, positionM: null, openPct: kind === 'window' ? null : 100, insectScreen: false, securityBars: false })
export const emptyHeat = (): VisitHeat => ({ key: newKey(), description: '', quantity: 1, powerW: null, surfaceTempC: null, lengthM: null, widthM: null, heightM: null, xM: null, yM: null })
export const emptyVent = (kind: ExistingVentKind): VisitVent => ({ key: newKey(), kind, quantity: 1, works: true, throatCm: null, areaM2: null, flowM3h: null, diameterCm: null, place: null })

/** Typical machines, as the core offers them: watts and size. */
export const TYPICAL_HEAT: { id: string; powerW: number; size: [number, number, number] }[] = [
  { id: 'small_industrial_oven', powerW: 5000, size: [1.2, 1.0, 1.8] },
  { id: 'four_burner_range', powerW: 8000, size: [0.8, 0.7, 0.9] },
  { id: 'air_compressor', powerW: 2000, size: [1.2, 0.6, 1.0] },
  { id: 'welding_machine', powerW: 3000, size: [0.6, 0.4, 0.7] },
  { id: 'electric_motor_10hp', powerW: 1000, size: [0.6, 0.4, 0.4] },
  { id: 'injection_or_extrusion_machine', powerW: 6000, size: [4.0, 1.2, 1.8] },
  { id: 'commercial_refrigerator', powerW: 500, size: [1.2, 0.8, 2.0] },
  { id: 'computer_workstation', powerW: 150, size: [0.6, 0.5, 0.5] },
]

/** Shots of the capture guide of the app; the required ones may be marked as not applicable. */
export const SHOTS: { id: string; required: boolean }[] = [
  ...['facade_A', 'facade_B', 'facade_C', 'facade_D', 'corner_AB', 'corner_BC', 'corner_CD', 'corner_DA', 'roof_inside'].map((id) => ({ id, required: true })),
  ...['roof_outside', 'opening', 'heat_source'].map((id) => ({ id, required: false })),
]

// --- What is missing -------------------------------------------------------

export type SectionId = 'project' | 'place' | 'use' | 'sizes' | 'roof' | 'walls' | 'openings' | 'heat' | 'thermal' | 'vents' | 'photos' | 'consent' | 'notes'

export interface Missing {
  section: SectionId
  /** Text of the question, in the `visit` dictionary. */
  label: string
  /** Without it there is no 3D model, so no file. */
  blocks: boolean
  /** Which element of a list, and how many of it are incomplete. */
  item?: number
}

const isSet = (v: number | null) => v !== null && v > 0

/** An opening, a source or a vent with what the calculation needs. */
export const openingDone = (o: VisitOpening) => o.wall !== null && isSet(o.widthM) && isSet(o.heightM)
export const heatDone = (h: VisitHeat) => isSet(h.powerW) || h.surfaceTempC !== null
export const thermalDone = (p: VisitThermal) => p.place.trim() !== ''
export const ventDone = (v: VisitVent) => !v.works || (v.kind === 'wind_turbine' ? isSet(v.throatCm) : v.kind === 'roof_opening' ? isSet(v.areaM2) : isSet(v.flowM3h) && (v.kind === 'exhaust_fan' || v.place !== null))

export function missingOf(v: Visit): Missing[] {
  const out: Missing[] = []
  const ask = (ok: boolean, section: SectionId, label: string, blocks = false) => void (ok || out.push({ section, label, blocks }))
  ask(v.name.trim() !== '', 'project', 'name', true)
  ask(v.lat !== null && v.lon !== null ? true : v.mapsUrl.trim() !== '', 'place', 'secPlace')
  ask(v.altitudeM !== null, 'place', 'altitude')
  ask(v.use !== null, 'use', 'use', true)
  ask(v.people !== null, 'use', 'people')
  ask(isSet(v.lengthM), 'sizes', 'length', true)
  ask(isSet(v.widthM), 'sizes', 'width', true)
  ask(isSet(v.eaveHeightM), 'sizes', 'eaveHeight', true)
  ask(v.roof.shape === 'flat' || isSet(v.ridgeHeightM), 'sizes', 'ridgeHeight')
  ask(v.azimuthDeg !== null, 'sizes', 'azimuth')
  ask(v.roof.shape !== null, 'roof', 'roofShape')
  ask(v.roof.material !== null, 'roof', 'roofMaterial')
  ask(v.ceiling.exists !== null, 'roof', 'ceiling')
  if (v.ceiling.exists) {
    ask(isSet(v.ceiling.heightM), 'roof', 'ceilingHeight')
    ask(v.ceiling.connection !== 'grilles' || isSet(v.ceiling.grilleAreaM2), 'roof', 'grilleArea')
  }
  const list = <T>(items: T[], none: boolean, done: (item: T) => boolean, section: 'openings' | 'heat' | 'vents', label: string) => {
    ask(items.length > 0 || none, section, label)
    items.forEach((item, i) => done(item) || out.push({ section, label, blocks: false, item: i + 1 }))
  }
  list(v.openings, v.none.openings, openingDone, 'openings', 'secOpenings')
  list(v.heat, v.none.heat, heatDone, 'heat', 'secHeat')
  v.thermal.forEach((p, i) => thermalDone(p) || out.push({ section: 'thermal', label: 'thermalPoint', blocks: false, item: i + 1 }))
  list(v.vents, v.none.vents, ventDone, 'vents', 'secVents')
  ask(SHOTS.every((s) => !s.required || v.photos[s.id]), 'photos', 'secPhotos')
  ask(v.consent.granted, 'consent', 'secConsent')
  return out
}

// --- The project it becomes ------------------------------------------------

/** Recommended air changes (DIN 1946) and heat per person, as the core sets them on a new project. */
const BY_USE: Record<UseType, { ach: [number, number]; personW: number }> = {
  residential: { ach: [3, 8], personW: 75 },
  office: { ach: [4, 8], personW: 75 },
  assembly_workshop: { ach: [4, 8], personW: 100 },
  warehouse: { ach: [5, 10], personW: 100 },
  foundry: { ach: [8, 15], personW: 130 },
  kitchen: { ach: [10, 15], personW: 100 },
  polluting_workshop: { ach: [10, 20], personW: 130 },
  welding_workshop: { ach: [20, 30], personW: 130 },
  other: { ach: [4, 8], personW: 100 },
}

export function toProject(v: Visit, now: string): Project {
  const use = v.use ?? 'other'
  const { ach: [min, max], personW } = BY_USE[use]
  return {
    id: v.id.replace(/[^A-Za-z0-9-]/g, ''),
    name: v.name.trim(),
    client: { ...v.client },
    location: {
      address: v.address.trim(), city: v.city.trim(), lat: v.lat, lon: v.lon, altitudeM: v.altitudeM ?? 0,
      terrain: v.terrain ?? 'suburban', shelter: v.shelter ?? 'semi_sheltered', source: 'manual', mapsUrl: v.mapsUrl.trim(),
    },
    use,
    status: 'model',
    measurements: { lengthM: v.lengthM, widthM: v.widthM, eaveHeightM: v.eaveHeightM, referenceDescription: v.referenceDescription, referenceLengthM: v.referenceLengthM },
    consent: { granted: v.consent.granted, grantedBy: v.consent.by, date: v.consent.granted ? v.date : '', method: v.consent.method, note: '' },
    parameters: { targetAch: Math.round(min + 0.2 * (max - min)), maxIndoorTempC: v.maxIndoorTempC, loads: { people: v.people ?? 0, heatPerPersonW: personW, lightingWM2: 8 }, designMonth: null, operation: { hoursPerDay: 10, daysPerWeek: 6 } },
    climate: null, scenarios: [], proposals: [], activeProposalId: null,
    skippedShots: SHOTS.filter((s) => s.required && v.photos[s.id] === 'skipped').map((s) => s.id),
    aiBudgetUsd: 5,
    createdBy: v.visitor.trim(), createdAt: now, updatedAt: now,
  }
}

/** Usual width, height and sill of an opening nobody measured, as the core assumes them. */
const TYPICAL_OPENING: Record<OpeningKind, [number, number, number]> = { window: [1.2, 1.0, 1.1], door: [1.0, 2.1, 0], gate: [3.0, 3.5, 0], louver: [0.6, 0.4, 2.0], lattice: [0.6, 0.4, 2.0] }
const OPENING_PREFIX: Record<OpeningKind, string> = { window: 'V', door: 'P', gate: 'P', louver: 'R', lattice: 'R' }
const round2 = (v: number) => Math.round(v * 100) / 100
const clamp = (v: number, low: number, high: number) => Math.min(Math.max(v, low), Math.max(low, high))

/** The 3D model of the visit, or null while it has no length, width and height. What was not measured is assumed and marked. */
export function toModel(v: Visit, locale: Locale): BuildingModel | null {
  const { lengthM, widthM, eaveHeightM } = v
  if (!isSet(lengthM) || !isSet(widthM) || !isSet(eaveHeightM)) return null
  const [length, width, eave] = [lengthM!, widthM!, eaveHeightM!]
  const t = (key: Parameters<typeof translate<'visit'>>[2], params?: Record<string, string>) => translate(locale, 'visit', key, params)
  const f = createFormatter(METRIC, locale)
  const questions: Omit<Question, 'id'>[] = []
  const raise = (key: string, critical: boolean, params: Record<string, string> = {}) => questions.push({ text: '', critical, answer: '', resolved: false, message: { key, params } })

  const flat = v.roof.shape === 'flat'
  const ridgeKnown = isSet(v.ridgeHeightM) && v.ridgeHeightM! >= eave
  if (!flat && !ridgeKnown) raise('recon.question.ridge_height_unknown', false)
  if (v.azimuthDeg === null) raise('recon.question.facade_bearing', true)
  if (v.roof.material === null) questions.push({ text: t('askRoofMaterial'), critical: false, answer: '', resolved: false, message: null })

  const ceiling = v.ceiling.exists === true
  const ceilingHeight = ceiling ? round2(isSet(v.ceiling.heightM) ? v.ceiling.heightM! : Math.min(Math.max(eave * 0.9, 2.2), eave)) : 0
  if (ceiling && !isSet(v.ceiling.heightM)) raise('recon.question.ceiling_height_unknown', true)
  if (ceiling && v.ceiling.connection === 'grilles' && !isSet(v.ceiling.grilleAreaM2)) raise('recon.question.ceiling_grille_area', true)

  const count: Record<string, number> = {}
  const nextId = (prefix: string) => `${prefix}${(count[prefix] = (count[prefix] ?? 0) + 1)}`
  const top = ceiling ? ceilingHeight : eave

  const openings: Opening[] = v.openings.flatMap((o) => {
    // Without a wall it goes to the first one that is not shared, and the app asks for its place.
    const wall = o.wall ?? WALL_IDS.find((id) => !v.walls[id].partyWall) ?? 'A'
    const wallLength = wall === 'A' || wall === 'C' ? length : width
    const [typicalWidth, typicalHeight, typicalSill] = TYPICAL_OPENING[o.kind]
    const several = Math.max(1, o.quantity)
    const placed = several === 1 && o.wall !== null && o.positionM !== null
    const pendingFields = (
      [['positionM', !placed], ['widthM', !isSet(o.widthM)], ['heightM', !isSet(o.heightM)], ['sillHeightM', o.sillHeightM === null], ['openableFraction', o.openPct === null]] as [PendingField, boolean][]
    ).flatMap(([field, missing]) => (missing ? [field] : []))
    const w = isSet(o.widthM) ? o.widthM! : Math.min(typicalWidth, wallLength)
    const sill = o.sillHeightM ?? Math.max(0, Math.min(typicalSill, top - 0.3))
    const h = isSet(o.heightM) ? o.heightM! : Math.max(0.2, Math.min(typicalHeight, top - sill))
    return Array.from({ length: several }, (_, i): Opening => {
      const id = nextId(OPENING_PREFIX[o.kind])
      if (pendingFields.some((p) => p === 'positionM' || p === 'widthM' || p === 'heightM')) raise('recon.question.confirm_opening', false, { opening: id, wall })
      // What was measured is kept as written, even if it does not fit: the app says so.
      const position = placed ? o.positionM! : clamp((wallLength * (i + 0.5)) / several, w / 2, wallLength - w / 2)
      return {
        id, kind: o.kind, wall, positionM: round2(position), widthM: round2(w), heightM: round2(h), sillHeightM: round2(sill), openableFraction: (o.openPct ?? (o.kind === 'window' ? 50 : 100)) / 100,
        insectScreen: o.insectScreen, securityBars: o.securityBars, confidence: pendingFields.length > 0 ? 0.4 : 1, photos: [], origin: 'advisor', note: '', pendingFields,
      }
    })
  })

  const heatSources: HeatSource[] = v.heat.flatMap((h) => {
    const several = Math.max(1, h.quantity)
    return Array.from({ length: several }, (_, i): HeatSource => ({
      id: nextId('H'), description: several > 1 ? `${h.description} ${i + 1}`.trim() : h.description.trim(),
      powerKw: isSet(h.powerW) ? h.powerW! / 1000 : null, surfaceTempC: isSet(h.powerW) ? null : h.surfaceTempC,
      xM: several === 1 ? h.xM : null, yM: several === 1 ? h.yM : null, zM: 0, lengthM: h.lengthM || 1, widthM: h.widthM || 1, heightM: h.heightM || 1, confidence: 1, photos: [], origin: 'advisor',
    }))
  })

  const existingVentilation: ExistingVentilation[] = v.vents.filter((x) => x.works).map((x) => {
    const fan = x.kind === 'exhaust_fan' || x.kind === 'supply_fan'
    return {
      id: nextId('X'), kind: x.kind, quantity: Math.max(1, x.quantity), description: '',
      throatCm: x.kind === 'wind_turbine' ? x.throatCm : null, areaM2: x.kind === 'roof_opening' ? x.areaM2 : null, flowM3h: fan ? x.flowM3h : null,
      wall: fan && x.place !== 'roof' ? x.place : null, spots: [], diameterCm: fan ? x.diameterCm : null, onRoof: x.kind === 'exhaust_fan' && x.place === 'roof', roofSpots: [], confidence: 1, photos: [], origin: 'advisor',
    }
  })

  // What the project has no field for travels as an answered question, so it is read in the app.
  const broken = v.vents.filter((x) => !x.works).map((x) => `${Math.max(1, x.quantity)} × ${translate(locale, 'enums', `existingVent.${x.kind}`)}`)
  const notes = [
    v.notes.trim(),
    v.schedule.trim() && t('noteSchedule', { value: v.schedule.trim() }),
    v.indoorTempC !== null && t('noteIndoor', { value: f.temp(v.indoorTempC) }),
    v.outdoorTempC !== null && t('noteOutdoor', { value: f.temp(v.outdoorTempC) }),
    broken.length > 0 && t('noteBroken', { value: broken.join(', ') }),
  ].filter(Boolean).join('\n')
  if (notes) questions.push({ text: t('noteTitle'), critical: false, answer: notes, resolved: true, message: null, internal: true })

  return {
    envelope: { use: v.use ?? 'other', lengthM: length, widthM: width, eaveHeightM: eave, ridgeHeightM: flat ? eave : ridgeKnown ? v.ridgeHeightM! : round2(eave + 0.1 * Math.min(length, width)), wallAAzimuthDeg: (v.azimuthDeg ?? 180) % 360, confidence: 1 },
    roof: {
      shape: v.roof.shape ?? 'gable', ridgeAxis: v.roof.ridgeAxis ?? (length >= width ? 'length' : 'width'), material: v.roof.material ?? 'fiber_cement', tone: v.roof.tone ?? 'medium', insulated: v.roof.insulated,
      ceiling: { exists: ceiling, heightM: ceilingHeight, connection: ceiling ? v.ceiling.connection : 'none', grilleAreaM2: ceiling && v.ceiling.connection === 'grilles' ? (v.ceiling.grilleAreaM2 ?? 0) : 0, grilles: [] },
      measuredSurfaceTempC: v.roof.topTempC, measuredUndersideTempC: v.roof.undersideTempC, confidence: flat || ridgeKnown ? 1 : 0.4,
    },
    walls: Object.fromEntries(WALL_IDS.map((id) => [id, { partyWall: v.walls[id].partyWall, material: v.walls[id].material ?? 'masonry' }])) as BuildingModel['walls'],
    openings, heatSources, existingVentilation,
    questions: questions.map((q, i) => ({ id: `Q${i + 1}`, ...q })),
  }
}
