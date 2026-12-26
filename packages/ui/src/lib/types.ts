// JSON contract between the Rust core (crates/yuxi-core) and the UI.
//
// This file is the single source of truth for every payload that crosses the
// boundary: the core serializes exactly these shapes (camelCase fields,
// snake_case enum values) and the UI never renames them. All physical
// quantities are metric; the unit is part of the field name (`lengthM`,
// `flowM3h`, `windKmh`). Unit conversion and translation happen only in the UI.

// ---------------------------------------------------------------------------
// Messages and errors
// ---------------------------------------------------------------------------

/**
 * A translatable message. The core never returns display text: it returns a
 * key from `src/i18n/messages/*.json` plus raw parameters (numbers in metric
 * units), and the UI renders it in the user's language and units.
 */
export interface Message {
  key: string
  params?: Record<string, string | number | boolean | null>
}

export type ErrorCode = 'validation' | 'not_found' | 'forbidden' | 'budget_exceeded' | 'network' | 'ai' | 'storage' | 'io' | 'internal'

export interface AppErrorJson extends Message {
  code: ErrorCode
  /** English rendering, for logs and as a last-resort fallback. */
  message: string
}

// ---------------------------------------------------------------------------
// Building model
// ---------------------------------------------------------------------------

export type UseType = 'residential' | 'office' | 'assembly_workshop' | 'warehouse' | 'foundry' | 'kitchen' | 'polluting_workshop' | 'welding_workshop' | 'other'
export type WallId = 'A' | 'B' | 'C' | 'D'
/** half_hip: three slopes (tres aguas); hip: four slopes (cuatro aguas). */
export type RoofShape = 'flat' | 'mono_pitch' | 'gable' | 'arched' | 'half_hip' | 'hip'
export type RidgeAxis = 'length' | 'width'
export type RoofMaterial = 'fiber_cement' | 'metal' | 'pvc' | 'insulated_panel' | 'polycarbonate' | 'clay_tile' | 'concrete_slab'
export type ColorTone = 'light' | 'medium' | 'dark'
export type WallMaterial = 'masonry' | 'concrete' | 'metal_sheet' | 'lightweight'
export type CeilingConnection = 'none' | 'grilles' | 'ducts'
export type OpeningKind = 'window' | 'door' | 'gate' | 'louver' | 'lattice'
export type DataOrigin = 'ai' | 'advisor'
export type ExistingVentKind = 'wind_turbine' | 'roof_opening' | 'exhaust_fan' | 'supply_fan'
/** Opening fields the AI could not estimate and that still hold a typical value. */
export type PendingField = 'positionM' | 'widthM' | 'heightM' | 'sillHeightM' | 'openableFraction'

/**
 * Local frame, seen from above with Z up: wall A (main facade) runs along
 * y = 0, wall B along x = length, wall C along y = width, wall D along x = 0.
 * Standing outside facing wall A, B is to the right, C at the back, D to the left.
 */
export interface Envelope {
  use: UseType
  /** Length of walls A and C. */
  lengthM: number
  /** Length of walls B and D. */
  widthM: number
  eaveHeightM: number
  ridgeHeightM: number
  /** Compass bearing wall A faces, in degrees clockwise from north. */
  wallAAzimuthDeg: number
  confidence: number
}
/** One grille in the ceiling: the plan position of its centre and its size along the length (x) and the width (y). */
export interface CeilingGrille { id: string; xM: number; yM: number; lengthM: number; widthM: number }
export interface Ceiling {
  exists: boolean
  heightM: number
  connection: CeilingConnection
  /** Total typed by hand; it counts while no grille is drawn. */
  grilleAreaM2: number
  /** Grilles drawn one by one; when there are any, their sizes give the area. */
  grilles: CeilingGrille[]
}
export interface Roof {
  shape: RoofShape
  ridgeAxis: RidgeAxis
  material: RoofMaterial
  tone: ColorTone
  insulated: boolean
  ceiling: Ceiling
  /** Temperature measured on top of the roof under the sun; the core calibrates the roof's solar absorption to it. */
  measuredSurfaceTempC: number | null
  /** Temperature measured right under the roof at its highest part; only shown next to the simulated one. */
  measuredUndersideTempC: number | null
  confidence: number
}
export interface Wall { partyWall: boolean; material: WallMaterial }
export interface Opening {
  id: string
  kind: OpeningKind
  wall: WallId
  /** Distance from the wall's left end, seen from outside, to the opening's centre. */
  positionM: number
  widthM: number
  heightM: number
  sillHeightM: number
  /** Share of the opening that lets air through when open (0 to 1). */
  openableFraction: number
  insectScreen: boolean
  securityBars: boolean
  confidence: number
  /** Labels of the photos that support this element. */
  photos: string[]
  origin: DataOrigin
  note: string
  pendingFields: PendingField[]
}
/** Where the centre of one fan is on its wall. */
export interface WallSpot {
  /** Distance from the wall's left end, seen from outside, to the centre. */
  positionM: number
  /** Height of the centre above the floor. */
  heightM: number
}
/** An industrial fan in an exterior wall that blows outdoor air in at a known flow. */
export interface SupplyFan {
  id: string
  wall: WallId
  /** Distance from the wall's left end, seen from outside, to the centre. */
  positionM: number
  /** Height of the centre above the floor. */
  heightM: number
  diameterCm: number
  /** Air it blows in, per unit (m³/h). */
  flowM3h: number
  /** Price per unit quoted by the advisor, for a fan that is not in the catalog. */
  price: number | null
  /** Labour of installing it, for a fan that is not in the catalog. */
  laborPrice: number | null
  /** Catalog fan it is: its flow follows the fan's curve and its price is the catalog's. */
  modelId: string | null
}
/** A source of heat drawn as a movable box. Its heat is the nameplate power or, without one, what the core derives from the temperature measured on its surface. */
export interface HeatSource {
  id: string
  description: string
  powerKw: number | null
  /** Mean temperature measured on the surface of the source; used when `powerKw` is null. */
  surfaceTempC: number | null
  /** Plan position of the centre of the box. */
  xM: number | null
  yM: number | null
  /** Height of the base of the box above the floor. */
  zM: number
  /** Size of the box along the building's length (x), its width (y) and upwards. */
  lengthM: number
  widthM: number
  heightM: number
  confidence: number
  photos: string[]
  origin: DataOrigin
}
export interface ExistingVentilation {
  id: string
  kind: ExistingVentKind
  quantity: number
  description: string
  throatCm: number | null
  areaM2: number | null
  flowM3h: number | null
  /** Supply and exhaust fans: the wall they are in. */
  wall: WallId | null
  /** Fans in a wall: where each unit is on it. Fewer than `quantity` (or none) when not recorded: the rest are spread along the wall. */
  spots?: WallSpot[]
  /** Supply and exhaust fans: diameter of the ring; null when unknown (60 cm is taken). */
  diameterCm?: number | null
  /** Exhaust fans: on the roof instead of in a wall. */
  onRoof?: boolean
  /** Wind turbines, and exhaust fans on the roof: where each unit is on the plan. Fewer than `quantity` (or none) when not recorded: the rest are spread along the ridge. */
  roofSpots?: [number, number][]
  confidence: number
  photos: string[]
  origin: DataOrigin
}
export interface Question {
  id: string
  /** Written by the AI or the advisor. Empty when `message` is set. */
  text: string
  critical: boolean
  answer: string
  resolved: boolean
  /** Set for questions the core itself raises during reconstruction, so the UI can translate them; null otherwise. */
  message: Message | null
  /** The advisor's own notes: never printed for the client. */
  internal?: boolean
}
export interface BuildingModel {
  envelope: Envelope
  roof: Roof
  walls: Record<WallId, Wall>
  openings: Opening[]
  heatSources: HeatSource[]
  existingVentilation: ExistingVentilation[]
  questions: Question[]
}
export interface Finding {
  /** Errors block the simulation; warnings only inform. */
  severity: 'error' | 'warning'
  /** `envelope`, `roof`, `openings`, `questions`, or the id of the affected element. */
  element: string
  message: Message
}
export type ModelOrigin = 'ai' | 'manual' | 'base' | 'sample' | 'imported'
export interface ModelVersion { version: number; origin: ModelOrigin; note: string; author: string; createdAt: string }

// ---------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------

export type Terrain = 'open' | 'suburban' | 'urban'
export type Shelter = 'exposed' | 'semi_sheltered' | 'sheltered'
export type ScenarioKind = 'calm' | 'mean_wind' | 'high_wind' | 'day_night' | 'night' | 'custom'
export type LayoutStrategy = 'ridge' | 'uniform' | 'heat_sources' | 'away_from_inlets' | 'manual'
export type ProjectStatus = 'capture' | 'model' | 'simulated' | 'reported'
export type LocationSource = 'manual' | 'city' | 'photo_gps' | 'map' | 'map_link'
export type ProposalStatus = 'draft' | 'final'

export interface Client { name: string; contact: string; phone: string; email: string }
export interface Location {
  address: string
  city: string
  lat: number | null
  lon: number | null
  altitudeM: number
  terrain: Terrain
  shelter: Shelter
  source: LocationSource
  /** Link to the site on a map (the one the client shares from Google Maps), as given. */
  mapsUrl: string
}
export interface SiteMeasurements {
  lengthM: number | null
  widthM: number | null
  eaveHeightM: number | null
  referenceDescription: string
  referenceLengthM: number | null
}
/** Client authorization to process their photos and data (Colombian Law 1581 of 2012). */
export interface Consent { granted: boolean; grantedBy: string; date: string; method: string; note: string }
export interface InternalLoads { people: number; heatPerPersonW: number; lightingWM2: number }
export interface Scenario {
  id: string
  /** User-given name. Empty for generated scenarios: the UI labels them from `kind` and `month`. */
  name: string
  kind: ScenarioKind
  month: number | null
  /** Meteorological wind at 10 m. */
  windKmh: number
  /** Bearing the wind blows from. */
  windDirectionDeg: number
  outdoorTempC: number
  solarRadiationWm2: number
  /** Daily mean temperature the floor slab tends to; null uses the outdoor temperature. */
  dailyMeanTempC: number | null
  occupancy: number
  /** Opening id to open fraction (0 closed, 1 open). Missing ids are open. */
  openingStates: Record<string, number>
  isDesign: boolean
}
export interface TurbineGroup {
  modelId: string
  quantity: number
  neckHeightM: number
  strategy: LayoutStrategy
  /** Plan position (x, y) of each unit. */
  positions: [number, number][]
  baseId: string | null
}
/** Thermal paint the proposal applies on the roof. */
export interface RoofCoatingUse {
  coatingId: string
  /** Share of the roof that is coated (0 to 1). */
  coverage: number
}
export interface Proposal {
  /** Unique within the project. The core names it (`P1`, `P2`...) when it is saved empty. */
  id: string
  /** User-given title; empty means the UI composes one from the groups. */
  title: string
  /** One of several drafts, or the one chosen for the client (one at most). */
  status: ProposalStatus
  groups: TurbineGroup[]
  /** Low inlet louvers the proposal adds. */
  inletLouvers: Opening[]
  /** Fans in the walls that blow outdoor air in, to make up for the inlets. */
  supplyFans: SupplyFan[]
  /** Powered fans already on site it stops or turns around. Missing in links published before it could. */
  installedFans?: InstalledFanChange[]
  roofCoating: RoofCoatingUse | null
  /** Quoted with the labour of installing it. */
  includesLabor: boolean
  note: string
  /** Set when the proposal is the first phase of a complete one. Missing in proposals saved before phases. */
  phase?: ProposalPhase | null
}
/** How a proposal leaves a powered fan already on site: off, or an exhaust fan of a wall turned around to blow air in. */
export type InstalledFanUse = 'suspended' | 'blows_in'
/** `id` is the one of the fans in the model's existing ventilation. */
export interface InstalledFanChange { id: string; useAs: InstalledFanUse }
/** Units already on site a proposal changes. */
export interface InstalledFanUnits { suspended: number; reversed: number }
/** Where a phase's equipment goes first: over the heat sources, or spread over the building. */
export type PhaseFocus = 'heat_sources' | 'spread' | 'half'
/** First phase of the complete proposal `of`: `share` (0 to 1) of its equipment, in the same places. */
export interface ProposalPhase { of: string; share: number; focus: PhaseFocus }
export interface Parameters { targetAch: number; maxIndoorTempC: number | null; loads: InternalLoads; designMonth: number | null; operation: Operation }
/** How much of the year the ventilation works. */
export interface Operation { hoursPerDay: number; daysPerWeek: number }

export type WeatherProviderId = 'open_meteo' | 'nasa_power'
export interface PeriodSummary {
  meanWindKmh: number
  p10WindKmh: number
  p50WindKmh: number
  p90WindKmh: number
  windDirectionDeg: number
  meanTempC: number
  /** Mean of each day's maximum (daytime) or minimum (night). */
  extremeTempC: number
  solarRadiationWm2: number
  humidityPct: number
  hours: number
}
export interface ClimateMonth { month: number; day: PeriodSummary; night: PeriodSummary }
export interface CityClimate {
  city: string
  calmMonthWindKmh: number
  windyMonthWindKmh: number
  typicalMaxTempC: number
  meanTempC: number
  typicalSolarWm2: number
}
export interface Climate {
  provider: WeatherProviderId | 'city_preset'
  /** True when the provider was called with a commercial licence key. */
  licensed: boolean
  fetchedAt: string
  /** Calendar year of the hourly series; null for city presets. */
  year: number | null
  lat: number
  lon: number
  elevationM: number | null
  months: ClimateMonth[]
  city: CityClimate | null
}

export interface Project {
  id: string
  name: string
  client: Client
  location: Location
  use: UseType
  status: ProjectStatus
  measurements: SiteMeasurements
  consent: Consent
  parameters: Parameters
  climate: Climate | null
  scenarios: Scenario[]
  /** Every proposal worked on for this project: drafts and, at most, one final. */
  proposals: Proposal[]
  /** Proposal open in the editor: the one the simulation and the report use. */
  activeProposalId: string | null
  /** Capture-guide shots marked "not applicable" (party wall, unreachable roof). */
  skippedShots: string[]
  aiBudgetUsd: number
  createdBy: string
  createdAt: string
  updatedAt: string
}
export interface ProjectSummary {
  id: string
  name: string
  client: string
  city: string
  use: UseType
  status: ProjectStatus
  updatedAt: string
  photos: number
  spentUsd: number
}

// ---------------------------------------------------------------------------
// Photos and reconstruction
// ---------------------------------------------------------------------------

export type PhotoIssue = 'none' | 'dark' | 'overexposed' | 'blurry'
export interface PhotoQuality { sharpness: number; brightness: number; acceptable: boolean; issue: PhotoIssue }
export interface Gps { lat: number; lon: number; altitudeM: number | null; headingDeg: number | null }
/** What a picture of a thermal camera shows: the point of the building and its reading. */
export interface ThermalPoint { place: string; tempC: number | null }
export interface Photo {
  id: string
  projectId: string
  /** Short label (F01, F02...) the AI and the advisor use to cite the photo. */
  label: string
  originalName: string
  width: number
  height: number
  tokens: number
  /** Capture-guide shot id; empty when unassigned. */
  shot: string
  quality: PhotoQuality
  included: boolean
  gps: Gps | null
  capturedAt: string | null
  /** Only on pictures of a thermal camera, which are never sent to the AI. */
  thermal: ThermalPoint | null
  analysis: { view: string; description: string; usefulness: string } | null
  createdAt: string
}
/** Capture-guide shot. Ids: facade_A..D, corner_AB/BC/CD/DA, roof_inside, roof_outside, opening, heat_source, thermal, other. */
export interface ShotDef { id: string; required: boolean; multiple: boolean }
export interface ShotStatus { shot: string; required: boolean; photos: number; skipped: boolean; missing: boolean }
export interface Estimate {
  model: string
  photos: number
  photosToAnalyze: number
  inputTokens: number
  outputTokens: number
  costUsd: number
  spentUsd: number
  budgetUsd: number
  exceedsBudget: boolean
}
export interface JobState {
  active: boolean
  stage: 'analysis' | 'fusion' | 'validation' | 'done' | 'error' | ''
  done: number
  total: number
  /** Label of the last photo analysed, for the progress line. */
  lastPhoto: string
  error: AppErrorJson | null
  /** Model version created on success. */
  version: number | null
  /** The AI's one-paragraph summary of the building. */
  summary: string
}

// ---------------------------------------------------------------------------
// Simulation
// ---------------------------------------------------------------------------

export type PathKind = 'opening' | 'proposed_louver' | 'turbine' | 'existing' | 'ceiling' | 'supply_fan'
export interface PathResult {
  /** Opening id, turbine model id, existing-ventilation id, supply-fan id, or `ceiling`. */
  id: string
  kind: PathKind
  /** Set for wall openings and proposed louvers; the wall is also set for supply fans. */
  openingKind: OpeningKind | null
  wall: WallId | null
  /** Set for turbines and existing ventilation. */
  quantity: number | null
  /** Catalog model name, or the description of an existing element. */
  name: string | null
  existingKind: ExistingVentKind | null
  inflowM3h: number
  outflowM3h: number
  effectiveAreaM2: number
  heightM: number
  cp: number | null
  /** Net flow of each turbine placed on the roof, in the order of its positions (positive enters). */
  unitFlowsM3h?: number[]
}
export interface Assumptions {
  outdoorDensity: number
  indoorDensity: number
  roofWindMs: number
  turbineWindMs: number
  dynamicPressurePa: number
  wallCp: Record<string, number>
  openingCd: number
  roofUValue: number
  exteriorFilmCoefficient: number
  solAirTempC: number
  floorMassTempC: number
  turbineSuctionPa: Record<string, number>
  spinFraction: Record<string, number>
}
/** The roof as a heat source in one scenario. */
export interface RoofThermal {
  /** Share of the solar radiation the roof absorbs in this run. */
  absorptance: number
  /** Outer face: what a thermometer reads on top of the roof. */
  outerSurfaceTempC: number
  /** Inner face: what it reads from below, at the highest part. */
  innerSurfaceTempC: number
  /** Air right under the roof: the attic, or the room without a ceiling. */
  airBelowTempC: number
  /** Heat the roof gives to the air below, per square metre of roof. */
  heatFluxWm2: number
  heatKw: number
}
export interface HeatSourceResult {
  id: string
  /** With everything running; the balance scales it by the occupancy. */
  powerKw: number
  /** Derived from the temperature measured on its surface. */
  fromTemperature: boolean
}
export interface RoofCalibration {
  measuredTempC: number
  /** Absorptance every run uses instead of the one of the roof's tone. */
  absorptance: number
  reachedTempC: number
  /** Set when the measurement could not be used or reproduced. */
  notice: Message | null
}
export interface SimResult {
  scenarioId: string
  outdoorTempC: number
  indoorTempC: number
  atticTempC: number | null
  /** Outdoor air entering the occupied space, without what comes in backwards through the extractors. */
  freshAirM3h: number
  /** Air that comes in through wind turbines working backwards. */
  reversedM3h?: number
  ach: number
  minutesPerAirChange: number | null
  turbineFlowM3h: number
  indoorPressurePa: number
  solarGainKw: number
  internalGainKw: number
  roof: RoofThermal
  /** Heat of each source of the model that counts in the balance. */
  heatSources: HeatSourceResult[]
  volumeM3: number
  inletAreaM2: number
  turbineAreaM2: number
  paths: PathResult[]
  assumptions: Assumptions
  notices: Message[]
  converged: boolean
  iterations: number
  engineVersion: string
}
export interface Simulation {
  createdAt: string
  engineVersion: string
  modelVersion: number
  targetAch: number
  current: SimResult[]
  proposed: SimResult[] | null
  /** Proposal `proposed` was simulated with: the one open in the editor. */
  proposalId: string | null
  /** Set when the roof was fitted to a temperature measured on site. */
  roofCalibration: RoofCalibration | null
  findings: Finding[]
}
export interface FlowPoint {
  id: string
  x: number
  y: number
  z: number
  flowM3s: number
  /** What it crosses the roof through. Missing for the walls, the ceiling and in links published before it existed. */
  roof?: 'turbine' | 'opening'
}
export interface FlowField {
  nx: number
  ny: number
  nz: number
  cellSizeM: number
  /** Three little-endian f32 (x, y, z) per cell, base64. Cell (i, j, k) is at `i + nx * (j + ny * k)`. */
  velocityB64: string
  /** One byte per cell: 1 air, 0 outside the building. */
  fluidB64: string
  /** One little-endian f32 (deg C) per cell, base64. */
  temperatureB64: string
  sources: FlowPoint[]
  sinks: FlowPoint[]
  maxSpeedMs: number
  meanSpeedMs: number
  flowM3h: number
  domainHeightM: number
  iterations: number
  /** Set when there is no circulation to show. */
  notice: Message | null
  outdoorTempC: number
  indoorTempC: number
  hotZoneTempC: number
}

export interface ScenarioSummary {
  scenarioId: string
  kind: ScenarioKind
  isDesign: boolean
  windKmh: number
  ach: number
  flowM3h: number
  indoorTempC: number
  outdoorTempC: number
  meetsTarget: boolean
}
export interface ProposalComparison {
  id: string
  /** Empty when the proposal cannot be simulated. */
  results: ScenarioSummary[]
  meetsDesign: boolean
  /** Outer face of the roof in the design scenario. */
  roofSurfaceTempC: number | null
  turbines: number
  coatingAreaM2: number
  supplyFans: number
  /** Air the supply fans blow in, all together (m³/h). */
  supplyFlowM3h: number
  /** Equipment and coating at catalog prices; null while a price is missing. */
  cost: number | null
  /** Why it could not be simulated (an item left the catalog). */
  error: Message | null
}
/** Every proposal of the project simulated side by side. */
export interface ProposalsComparison {
  targetAch: number
  designScenarioId: string | null
  current: ScenarioSummary[]
  currentRoofSurfaceTempC: number | null
  proposals: ProposalComparison[]
}
export interface InletCheck {
  /** Effective area (Cd x A) of the inlets open in the design scenario. */
  inletAreaM2: number
  throatAreaM2: number
  ratio: number
  /** Share of the unrestricted flow the inlets let through (orifices in series). */
  passThrough: number
  /** Gross louver opening area the alternative adds. */
  louverAreaM2: number
  sufficient: boolean
  status: 'louvers_added' | 'sufficient' | 'restrictive'
}
export interface Alternative {
  id: string
  modelId: string
  modelName: string
  nominalDiameterIn: number
  quantity: number
  /** Why this quantity: the smallest that meets the target, cannot be met, meets it in calm... */
  reason: Message
  proposal: Proposal
  results: ScenarioSummary[]
  meetsDesign: boolean
  meetsCalm: boolean
  inlets: InletCheck
  baseName: string | null
  baseNote: string | null
  /** Null while a catalog price is missing. */
  cost: number | null
  notices: Message[]
}
/** The unit the advisor chose to make up for the inlets. */
export type FanPlacement = 'spread' | 'windward'
export interface FanSpec {
  diameterCm: number
  /** Rated flow; a catalog model brings its own. */
  flowM3h: number
  /** Centre above the floor; null takes the usual 2.5 m. */
  heightM?: number | null
  /** For a fan that is not in the catalog. */
  price?: number | null
  laborPrice?: number | null
  modelId?: string | null
  /** Over every free wall, or the windward wall of the design scenario first. */
  placement?: FanPlacement
}
/** Fewest fans of the chosen unit that bring the proposal to the target in the design scenario. */
export interface SupplySizing {
  scenarioId: string
  targetAch: number
  /** With the proposal's other measures and no supply fans. */
  achWithout: number
  achWith: number
  quantity: number
  /** Most fans of this size the free stretches of the walls take. */
  capacity: number
  /** Whether the target is met, already without fans or with them. */
  meets: boolean
  fans: SupplyFan[]
}
/** Where the air goes in one scenario, against what the target needs. */
export interface AirFlows {
  scenarioId: string
  /** Air of the occupied space: what one air change renews. */
  volumeM3: number
  targetAch: number
  /** Volume times target. */
  requiredFlowM3h: number
  freshAirM3h: number
  ach: number
  /** 0 when the target is met. */
  missingFlowM3h: number
  openingsInM3h: number
  openingsOutM3h: number
  /** Blown in by fans, installed or proposed. */
  supplyInM3h: number
  exhaustOutM3h: number
  extractorsOutM3h: number
  /** Comes in through wind turbines working backwards; it does not count as renewed. */
  extractorsInM3h: number
}
/** A year of the ventilation: its electricity and its carbon footprint. */
export interface FanEnergy {
  powerW: number
  kwhYear: number
  co2eKgYear: number
  /** Some fan has no power on record: it was worked out from its flow. */
  estimated: boolean
  /** Air renewed without electricity: what no powered fan moves. */
  naturalFlowM3h: number
  /** What powered fans would use and emit to move that air. */
  avoidedKwhYear: number
  avoidedCo2eKgYear: number
}
export interface OpeningPlan {
  /** Openings of the building not used fully open in the design scenario. */
  openFully: string[]
  /** Louvers to add, ready for the proposal. */
  louvers: Opening[]
  louverAreaM2: number
  ach: number
  meets: boolean
}
export interface SupplyPlan {
  /** What the proposal already blows in. */
  proposedFlowM3h: number
  /** Least flow to add. */
  missingFlowM3h: number
  /** Units that give it, ready for the proposal. */
  fans: SupplyFan[]
  unitName: string | null
  unitFlowM3h: number
  ach: number
  meets: boolean
  /** Over 25 Pa: the air does not find enough ways out. */
  needsOutlets: boolean
}
/** The building with some of its installed fans working another way. */
export interface InstalledFansPlan {
  /** Ready for the proposal. */
  changes: InstalledFanChange[]
  freshAirM3h: number
  ach: number
  missingFlowM3h: number
  extractorsInM3h: number
  meets: boolean
  /** The air blown in would not find enough ways out. */
  needsOutlets: boolean
}
/** What to do with the powered fans already on site, before buying anything. */
export interface InstalledFansAdvice {
  /** Units it is about, and what they move all together. */
  units: number
  flowM3h: number
  recommended: InstalledFanUse
  suspend: InstalledFansPlan
  /** Null when nothing is missing or none can be turned around. */
  reverse: InstalledFansPlan | null
}
export interface AirAdvice {
  action: 'none' | 'open' | 'supply'
  /** Null when changing the fans on site brings nothing. */
  installed: InstalledFansAdvice | null
  open: OpeningPlan | null
  supply: SupplyPlan | null
  /** For a proposal that blows air in: the building opened up instead of those fans. */
  withoutFans: OpeningPlan | null
  /** The target is out of reach without blowing air in. */
  fansNeeded: boolean
}
export interface AirBalance extends AirFlows {
  energy: FanEnergy
  /** Null for the building as it is. */
  advice: AirAdvice | null
  /** What the fans of the advice add to the footprint. */
  supplyCo2eKgYear: number | null
  /** What stopping the installed fans the advice names takes off the footprint. */
  suspendedCo2eKgYear: number | null
}
/** The air of one stage of the project in the design scenario, and a year of its electricity. */
export interface StageAir extends AirFlows { energy: FanEnergy }

export interface Recommendation {
  targetAch: number
  volumeM3: number
  requiredFlowM3h: number
  designScenarioId: string
  current: ScenarioSummary[]
  alternatives: Alternative[]
  notes: Message[]
}

// ---------------------------------------------------------------------------
// Catalog and calibration
// ---------------------------------------------------------------------------

export interface CurvePoint { windKmh: number; flowM3h: number }
export interface TurbineModel {
  id: string
  name: string
  nominalDiameterIn: number
  throatCm: number
  material: string
  /** Free-delivery flow versus wind at turbine height. */
  curve: CurvePoint[]
  /** True while the curve comes from third-party datasheets, not own measurements. */
  curveProvisional: boolean
  curveSource: string
  curveVersion: string
  curveDate: string
  throatCd: number
  startupWindMs: number
  /** Measured flow / simulated flow, from field calibration. */
  correctionFactor: number
  /** In the organization's currency (`Settings.currency`). */
  price: number | null
  /** Its installation is quoted too, at `laborPrice` per unit with its base (null: to be defined). */
  includesLabor: boolean
  laborPrice: number | null
  active: boolean
}
export interface TurbineBase {
  id: string
  name: string
  roofMaterials: RoofMaterial[]
  throatCm: number | null
  price: number | null
  note: string
  active: boolean
}
/**
 * Thermal paint for the roof, entered as it is sold: by the drop of the roof's
 * surface temperature measured in a field test. The core turns it into the
 * share of the sun the painted roof absorbs.
 */
export interface RoofCoating {
  id: string
  name: string
  /** Drop of the outer surface temperature measured in the field test (deg C). */
  surfaceReductionC: number
  /** Roofing the test was made on, and its tone before painting. */
  testMaterial: RoofMaterial
  testTone: ColorTone
  /** Solar radiation at the time of the test (W/m2, horizontal). */
  testSolarWm2: number
  testSite: string
  /** Per square metre of roof, in the organization's currency. */
  pricePerM2: number | null
  /** Applying it is quoted too, at `laborPricePerM2` (null: to be defined). */
  includesLabor: boolean
  laborPricePerM2: number | null
  note: string
  active: boolean
}
/** One point of a wall fan's curve: the flow it delivers against a static pressure. */
export interface FanCurvePoint { pressurePa: number; flowM3h: number }
/** An industrial wall fan that blows air in, with its flow–pressure curve. */
export interface FanModel {
  /** `''` for a new one: the core names it. */
  id: string
  name: string
  diameterCm: number
  /** From 0 Pa upwards; the flow never rises. */
  curve: FanCurvePoint[]
  curveProvisional: boolean
  powerW: number | null
  price: number | null
  /** Its installation is quoted too, at `laborPrice` per unit (null: to be defined). */
  includesLabor: boolean
  laborPrice: number | null
  note: string
  active: boolean
}
export interface Catalog { turbines: TurbineModel[]; bases: TurbineBase[]; coatings: RoofCoating[]; fans: FanModel[] }
export interface CatalogChange {
  id: number
  date: string
  user: string
  entity: 'turbine' | 'base' | 'coating' | 'fan'
  entityId: string
  action: 'created' | 'updated'
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
}
export interface Measurement {
  id: string
  modelId: string
  date: string
  site: string
  /** Mean of several points across the throat. */
  throatSpeedMs: number
  pointsMeasured: number
  /** Outdoor wind at turbine height at the same moment. */
  windMs: number
  indoorTempC: number
  outdoorTempC: number
  /** Height between the air inlets and the throat. */
  stackHeightM: number
  altitudeM: number
  /** Free area of the inlets open during the reading; null if they did not restrict the flow. */
  inletAreaM2: number | null
  note: string
  recordedBy: string
}
export interface EvaluatedMeasurement { measurement: Measurement; measuredFlowM3h: number; simulatedFlowM3h: number; ratio: number | null }
export interface ModelCalibration {
  modelId: string
  name: string
  currentFactor: number
  suggestedFactor: number | null
  measurements: EvaluatedMeasurement[]
}

// ---------------------------------------------------------------------------
// Administration
// ---------------------------------------------------------------------------

export type Role = 'advisor' | 'engineer' | 'admin'
export type Locale = 'en' | 'es'
export interface User { id: string; name: string; role: Role; hasPin: boolean; active: boolean }
export interface UnitPrefs {
  length: 'm' | 'ft'
  flow: 'm3h' | 'cfm' | 'ls'
  temperature: 'c' | 'f'
  wind: 'kmh' | 'ms' | 'mph'
}
/** Per-user preferences. */
export interface Preferences { locale: Locale; units: UnitPrefs; theme: 'system' | 'light' | 'dark' }

/** White-label identity of the organization that runs this installation; shown on reports. */
export interface Branding {
  companyName: string
  taxId: string
  phone: string
  email: string
  city: string
  website: string
  tagline: string
  /** Report accent colour as `#rrggbb`. */
  accentColor: string
  /** PNG or JPEG data URL, or null. */
  logo: string | null
  reportFooter: string
}
export type AiMode = 'byok' | 'managed'
export interface AiSettings {
  /** `byok`: the organization's own Claude API key. `managed`: a vendor-run proxy authorised by a licence token. */
  mode: AiMode
  model: string
  photoResolution: 'high' | 'medium'
  defaultBudgetUsd: number
  managedBaseUrl: string
}
export interface WeatherSettings { provider: WeatherProviderId; openMeteoApiKey: string }
export interface MapSettings { tileUrlTemplate: string; attribution: string }
/** Where shared links are published; the key that authorizes it lives in the OS keychain. */
export interface ShareSettings { baseUrl: string }
export interface Settings {
  branding: Branding
  ai: AiSettings
  weather: WeatherSettings
  map: MapSettings
  share: ShareSettings
  /** ISO 4217 code used for catalog prices and quotes. */
  currency: string
}
export interface ApiUsage {
  id: number
  projectId: string
  date: string
  model: string
  stage: 'photo_analysis' | 'fusion'
  inputTokens: number
  outputTokens: number
  costUsd: number
  requestId: string
  /** Photo label or photo count, plus `fallback` when the fallback model answered. */
  note: string
}
export interface UsageSummary {
  records: ApiUsage[]
  byMonth: { month: string; costUsd: number; inputTokens: number; outputTokens: number; calls: number }[]
  /** `name` is null when the project was deleted. */
  byProject: { projectId: string; name: string | null; costUsd: number; calls: number }[]
}
// ---------------------------------------------------------------------------
// Shared links
// ---------------------------------------------------------------------------

/** What the advisor decides when publishing a link. */
export interface ShareOptions {
  /** Days until the link stops opening (1 to 365). */
  expiresInDays: number
  /** 4 to 8 digits the client must type; null for none. */
  pin: string | null
  includePrices: boolean
  /** The other proposals of the project, side by side. */
  includeOptions: boolean
  /** The last PDF report generated for the project. */
  includeReport: boolean
  /** Language the page opens in. */
  locale: Locale
}
export type ShareStatus = 'active' | 'expired' | 'revoked'
/** A link this installation published. Its address is only known here: the service keeps a hash of it. */
export interface ShareLink {
  id: string
  projectId: string
  url: string
  /** Proposal the link shows; null when it only shows the building today. */
  proposalId: string | null
  createdBy: string
  createdAt: string
  updatedAt: string
  expiresAt: string
  /** Grows each time the content of the link is replaced. */
  revision: number
  hasPin: boolean
  includePrices: boolean
  includeOptions: boolean
  includeReport: boolean
  locale: Locale
  status: ShareStatus
  /** Times the client opened it; null until the service answers. */
  views: number | null
  lastViewedAt: string | null
}
export interface SharedOption {
  id: string
  /** User-given title; empty means the page composes one from the items. */
  title: string
  status: ProposalStatus
  turbines: { name: string; quantity: number }[]
  /** Name of the roof coating, if it applies one. */
  coating: string | null
  coatingAreaM2: number
  /** Fans already on site it stops or turns around. Missing in links published before it could. */
  installedFans?: InstalledFanUnits
  /** Air supply fans it adds in the walls, and the air they blow in together. Missing in links published before they existed. */
  supplyFans?: number
  supplyFlowM3h?: number
  ach: number | null
  indoorTempC: number | null
  roofSurfaceTempC: number | null
  meetsDesign: boolean
  /** Only with prices included. */
  cost: number | null
  /** The cost has the labour in it. Missing in links published before it existed. */
  includesLabor?: boolean
}
/** Names of the files that may travel with a snapshot. */
export const SHARE_FILES = { fieldCurrent: 'field-current.json', fieldProposed: 'field-proposed.json', report: 'report.pdf', preview: 'preview.jpg' } as const
/**
 * Everything the client's page shows: a self-contained copy of the results,
 * built field by field by the core so nothing private travels. `schemaVersion`
 * lets the page keep opening links published by older versions of the app.
 */
export interface ShareSnapshot {
  schemaVersion: number
  appVersion: string
  engineVersion: string
  generatedAt: string
  locale: Locale
  currency: string
  branding: Branding
  project: { name: string; client: string; city: string; use: UseType; altitudeM: number }
  /** Geometry and heat only: no notes, photo references or open questions. */
  model: BuildingModel
  scenarios: Scenario[]
  designScenarioId: string | null
  targetAch: number
  achRange: AchRange
  current: SimResult[]
  proposed: SimResult[] | null
  /** The proposal as the 3D view draws it. */
  proposal: Proposal | null
  /** The same proposal as the report describes it; prices are null unless `pricesIncluded`. */
  proposalDetails: ReportData['proposal']
  /** Phase 1, phase 2 and the complete project; missing in links published before phases were shared. */
  phases?: ReportPhases | null
  /** Catalog data of the turbine models the proposal uses. */
  turbines: TurbineModel[]
  options: SharedOption[] | null
  pricesIncluded: boolean
  warnings: Message[]
  files: string[]
}

export interface ReportRecord { id: number; file: string; createdAt: string; author: string; appVersion: string; engineVersion: string }
/** Whether a saved report shows prices: the ones made without end their file name so. */
export const reportHasPrices = (r: ReportRecord) => !r.file.endsWith('-no-prices.pdf')

/** Shape of a proposal's video: for a screen or for a phone held upright. */
export type VideoFormat = 'horizontal' | 'vertical'
/** A video in the project's folder. */
export interface VideoRecord { file: string; format: VideoFormat; createdAt: string; sizeBytes: number }

export interface ProjectBundle {
  project: Project
  photos: Photo[]
  guide: ShotStatus[]
  model: { version: ModelVersion; model: BuildingModel; findings: Finding[] } | null
  simulation: Simulation | null
  spentUsd: number
  reports: ReportRecord[]
  job: JobState | null
}

export interface AppInfo {
  appVersion: string
  engineVersion: string
  dataDir: string
  session: User | null
  /** Active users, for the sign-in screen. */
  users: User[]
  aiCredential: { mode: AiMode; configured: boolean; suffix: string | null }
  /** Preferences of the signed-in user; defaults when nobody is signed in. */
  preferences: Preferences
  currency: string
}
export interface AchRange { use: UseType; min: number; max: number; suggested: number }
/** What the map calls a point. `address` is the nearest road mapped, so it is approximate. */
export interface NamedPoint { name: string | null; locality: string | null; address: string; municipality: string | null; department: string | null }
export interface Place { name: string; department: string; lat: number; lon: number; altitudeM: number }
export interface Lists {
  shots: ShotDef[]
  achRanges: AchRange[]
  /** Typical heat loads. Ids are translated by the UI. */
  /** Machines to start a heat source from: their usual heat and size. */
  typicalLoads: { id: string; powerKw: number; lengthM: number; widthM: number; heightM: number }[]
  /** Cities with offline climate averages. */
  cities: { name: string; lat: number; lon: number; altitudeM: number }[]
  /** Towns and cities of Colombia to place a project: the centre of each. */
  places: Place[]
  aiModels: { id: string; name: string; inputUsdPerMTok: number; outputUsdPerMTok: number }[]
  weatherProviders: WeatherProviderId[]
  maxPhotos: number
  confidenceThreshold: number
}

/** One stage of a proposal in two phases. */
export interface ReportPhase {
  /** Proposal it is; empty for phase 2, which is what the complete one adds. */
  id: string
  turbines: number
  supplyFans: number
  /** Fans already on site it stops or turns around. Missing in links published before it could. */
  installedFans?: InstalledFanUnits
  louvers: number
  coatingAreaM2: number
  /** At catalog prices; null while a price is missing. */
  cost: number | null
  /** The building once the stage is installed, in the design scenario; null for phase 2 (it ends as the complete one). */
  design: ScenarioSummary | null
  roofSurfaceTempC: number | null
  positions: [number, number][]
  /** The building with this stage installed, scenario by scenario; empty for phase 2. Missing in older reports. */
  scenarios?: StageScenario[]
  /** What the stage installs, line by line. Missing in older reports. */
  items?: StageItem[]
  /** Null when the proposal is quoted without labour. Missing in older links. */
  labor?: LaborQuote | null
}
export interface StageScenario {
  scenarioId: string
  ach: number
  freshAirM3h: number
  indoorTempC: number
  roofAboveC: number
  roofBelowC: number
  meetsTarget: boolean
}
export type StageItemKind = 'turbine' | 'base' | 'supply_fan' | 'louver' | 'coating'
export interface StageItem {
  kind: StageItemKind
  /** Catalog name; empty when there is none. */
  name: string
  /** In m2 for the coating. */
  quantity: number
  unitPrice: number | null
}
/** Labour of installing a proposal, by product. */
export interface LaborQuote {
  /** At the labour price of the catalog, or the one the advisor quoted. */
  items: StageItem[]
  /** Products without a labour price of their own: the quote does not cover installing them. */
  missing: StageItem[]
}
export interface ReportPhases {
  share: number
  focus: PhaseFocus
  first: ReportPhase
  second: ReportPhase
  complete: ReportPhase
  /** Units of phase 1 the complete proposal lacks in the same place. */
  strayUnits: number
}
export interface ReportData {
  branding: Branding
  currency: string
  project: Project
  model: BuildingModel
  modelVersion: ModelVersion
  geometry: {
    volumeM3: number
    occupiedVolumeM3: number
    floorAreaM2: number
    roofAreaM2: number
    pitchDeg: number
    maxHeightM: number
  }
  dataOrigin: {
    aiOpenings: number
    advisorOpenings: number
    resolvedQuestions: { text: string; message: Message | null; answer: string }[]
    modelVersions: number
  }
  photos: { id: string; label: string; shot: string; name: string }[]
  /** Pictures of the thermal camera, with the point they show and its reading. */
  thermalPhotos: { id: string; label: string; place: string; tempC: number | null }[]
  achRange: AchRange
  simulation: Simulation
  /** Air to renew and footprint of doing it; null without scenarios. */
  air: {
    current: StageAir
    /** Only for a proposal installed in two phases. */
    first: StageAir | null
    proposed: StageAir | null
    /** The proposal cannot do without the fans that blow air in. */
    fansNeeded: boolean
    hoursPerDay: number
    daysPerWeek: number
    gridKgCo2ePerKwh: number
  } | null
  designScenarioId: string | null
  proposal: {
    id: string
    status: ProposalStatus
    title: string
    note: string
    groups: {
      modelId: string
      name: string | null
      throatCm: number | null
      curveProvisional: boolean | null
      curveVersion: string | null
      correctionFactor: number | null
      price: number | null
      quantity: number
      neckHeightM: number
      positions: [number, number][]
      base: { name: string; note: string; price: number | null } | null
    }[]
    inletLouvers: Opening[]
    /** With the catalog price of the ones that name a model. */
    supplyFans: SupplyFan[]
    /** Fans already on site it stops or turns around. */
    installedFans?: InstalledFanChange[]
    /** Names of the catalog fans they name, by model id. */
    fanNames: Record<string, string>
    coating: {
      coatingId: string
      /** Catalog data; null if the coating is no longer in the catalog. */
      name: string | null
      surfaceReductionC: number | null
      testSite: string | null
      /** Share of the sun the coated roof absorbs. */
      absorptance: number | null
      pricePerM2: number | null
      coverage: number
      areaM2: number
    } | null
    /** Null without turbines. */
    inlets: InletCheck | null
    /** Null when it is quoted without labour. Missing in older links. */
    labor?: LaborQuote | null
    /** At catalog prices; null while a price is missing. */
    cost: number | null
  } | null
  /** Set when the proposal is installed in two phases. Missing in reports made before phases. */
  phases?: ReportPhases | null
  warnings: Message[]
  versions: { app: string; engine: string }
  generatedAt: string
  author: string
}
