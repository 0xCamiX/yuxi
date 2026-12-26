// Every command the core exposes, with its arguments and result. The Rust
// command registry (crates/yuxi-core/src/app/commands) implements exactly this
// map; `call()` in ./api.ts is typed against it, so a mismatch is a compile error
// on the UI side and a failing contract test on the core side.
//
// `role` is the minimum role the core enforces. `public` commands work before
// sign-in.

import type {
  AirBalance, AppInfo, BuildingModel, Catalog, CatalogChange, Estimate, FanModel, FanSpec, Finding, FlowField, JobState, LayoutStrategy, Lists, Measurement, NamedPoint,
  ModelCalibration, ModelVersion, PhaseFocus, Photo, Preferences, Project, ProjectBundle, ProjectSummary, Proposal, ProposalsComparison, Recommendation, ReportData,
  RoofCoating, Settings, ShareLink, ShareOptions, SimResult, Simulation, SupplySizing, ThermalPoint, TurbineBase, TurbineModel, UsageSummary, UseType, User, Client, Location, AppErrorJson, Locale, AiMode, VideoFormat, VideoRecord,
} from './types'

export interface Commands {
  // --- App and session (public) ------------------------------------------
  /** First call of every page. `locale` only matters on first run, to seed the catalog and the admin user in that language. */
  app_info: { args: { locale?: Locale }; result: AppInfo }
  lists_get: { args: Record<string, never>; result: Lists }
  session_login: { args: { userId: string; pin?: string | null }; result: User }
  session_logout: { args: Record<string, never>; result: null }

  // --- Preferences (any signed-in user, own preferences) ------------------
  preferences_save: { args: { preferences: Preferences }; result: Preferences }

  // --- Administration (admin unless noted) --------------------------------
  users_list: { args: Record<string, never>; result: User[] }
  /** `pin` omitted keeps it, `''` removes it, 4+ digits sets it. New user: `id: ''`. */
  user_save: { args: { user: Omit<User, 'hasPin'> & { hasPin?: boolean }; pin?: string }; result: User }
  /** Any signed-in user; secrets (weather key) are masked for non-admins. */
  settings_get: { args: Record<string, never>; result: Settings }
  settings_save: { args: { settings: Settings }; result: Settings }
  /** Stores the credential for the active AI mode in the OS keychain after testing it (unless `skipTest`). */
  ai_credential_save: { args: { credential: string; skipTest?: boolean }; result: { mode: AiMode; configured: true; suffix: string; modelName: string } }
  ai_credential_test: { args: Record<string, never>; result: { modelName: string } }
  ai_credential_delete: { args: Record<string, never>; result: { configured: false } }

  // --- Projects (any signed-in user unless noted) --------------------------
  projects_list: { args: Record<string, never>; result: ProjectSummary[] }
  project_create: { args: { name: string; use: UseType; client?: Client; location?: Location }; result: ProjectBundle }
  /** Demo project in the user's language, with a model and scenarios but no photos. */
  project_create_sample: { args: Record<string, never>; result: ProjectBundle }
  project_get: { args: { id: string }; result: ProjectBundle }
  /** `status` and `climate` are owned by the core and ignored here. Only an admin may change `aiBudgetUsd`. The core names new proposals and keeps one final at most. */
  project_save: { args: { project: Project }; result: ProjectBundle }
  /** Admin. Deletes photos, models and reports; API usage records are kept. Refused while the project has shared links still open. */
  project_delete: { args: { id: string }; result: null }
  project_export: { args: { id: string; path: string }; result: { path: string } }
  /** Fails with `validation` / key `project.import.exists` unless `replace` when the project already exists. */
  project_import: { args: { path: string; replace?: boolean }; result: { id: string; name: string; exportedWithVersion: string | null } }

  // --- Photos ---------------------------------------------------------------
  photos_import: { args: { projectId: string; paths: string[] }; result: { imported: Photo[]; errors: { file: string; error: AppErrorJson }[] } }
  photo_update: { args: { id: string; shot?: string; included?: boolean; thermal?: ThermalPoint }; result: Photo }
  photo_delete: { args: { id: string }; result: null }
  /** JPEG data URL: thumbnail by default, the full analysis copy with `full`. */
  photo_image: { args: { id: string; full?: boolean }; result: { url: string } }

  // --- AI reconstruction ----------------------------------------------------
  recon_estimate: { args: { projectId: string }; result: Estimate }
  /** Fails with `budget_exceeded` unless `authorize` (admin only). Runs in the background: poll `recon_status`. */
  recon_start: { args: { projectId: string; authorize?: boolean }; result: Estimate }
  recon_status: { args: { projectId: string }; result: JobState | null }

  // --- Building model -------------------------------------------------------
  /** Empty shell from the site measurements, for working without AI. */
  model_create_base: { args: { projectId: string }; result: ProjectBundle }
  /** Saves a new version (none if identical to the current one). */
  model_save: { args: { projectId: string; model: BuildingModel; note?: string }; result: { version: number; findings: Finding[] } }
  /** Public. Stateless validation and derived geometry of an unsaved model. */
  model_validate: {
    args: { model: BuildingModel }
    result: { findings: Finding[]; volumeM3: number; roofAreaM2: number; pitchDeg: number; maxHeightM: number }
  }
  model_versions: { args: { projectId: string }; result: ModelVersion[] }
  model_version_get: { args: { projectId: string; version: number }; result: BuildingModel }

  // --- Location, climate and scenarios -------------------------------------
  /** Terrain elevation from a 90 m digital elevation model. Needs network. */
  location_elevation: { args: { lat: number; lon: number }; result: { elevationM: number } }
  /** What the point is called (OpenStreetMap): place, municipality and department; null where the map has no name for it. Needs network. */
  location_name: { args: { lat: number; lon: number }; result: NamedPoint | null }
  /** Reads the point out of a Google Maps link. Short links (the Share button) need network; `url` comes back as given. */
  location_from_link: { args: { url: string }; result: { lat: number; lon: number; url: string } }
  /** Downloads last calendar year from the configured weather provider and regenerates the default scenarios. */
  climate_download: { args: { projectId: string }; result: ProjectBundle }
  /** Offline monthly averages for a preset city. */
  climate_use_city: { args: { projectId: string; city: string }; result: ProjectBundle }
  /** Regenerates the default scenarios for a month (null = hottest), keeping custom ones and opening states. */
  scenarios_generate: { args: { projectId: string; month: number | null }; result: ProjectBundle }
  /** Includes the average of the day and the night among the scenarios, or takes it out. */
  scenarios_day_night: { args: { projectId: string; include: boolean }; result: ProjectBundle }

  // --- Simulation and recommendation ---------------------------------------
  simulate: { args: { projectId: string }; result: Simulation }
  flow_field: {
    args: { projectId: string; scenarioId: string; variant: 'current' | 'proposed'; cells?: number; /** With variant proposed: this proposal instead of the open one. */ proposal?: Proposal }
    result: { field: FlowField; result: SimResult }
  }
  recommend: { args: { projectId: string }; result: Recommendation }
  /** Every proposal of the project simulated side by side, to choose the final one. */
  proposals_compare: { args: { projectId: string }; result: ProposalsComparison }
  /** Public. Plan positions for `quantity` turbines under a layout strategy. */
  turbines_layout: { args: { model: BuildingModel; quantity: number; throatCm: number; strategy?: LayoutStrategy; /** Turbines already there (of the other phase, or placed by hand) the new ones keep clear of. */ avoid?: [number, number][] }; result: [number, number][] }
  /** Fewest supply fans of `fan` that bring `proposal` (as it stands in the editor) to the target in the design scenario, placed on the free walls. Its own supply fans are the ones replaced. */
  supply_fans_size: { args: { projectId: string; proposal: Proposal; fan: FanSpec }; result: SupplySizing }
  /** Air to renew in the design scenario, today or with `proposal`, and what to do about what is missing. `model` replaces the saved one. */
  air_balance: { args: { projectId: string; proposal?: Proposal; model?: BuildingModel }; result: AirBalance }
  /** First phase of `proposal` (as it stands in the editor): `share` of its equipment, in the same places, over the heat sources or spread. Not saved: the editor adds it as a new proposal. */
  proposal_first_phase: { args: { projectId: string; proposal: Proposal; share: number; focus: PhaseFocus }; result: Proposal }
  /** Phase 2: what `complete` adds to `first`, and how many units of `first` the complete proposal lacks in the same place. */
  proposal_second_phase: { args: { first: Proposal; complete: Proposal }; result: { proposal: Proposal; complete: Proposal; strayUnits: number } }

  // --- Catalog and calibration ---------------------------------------------
  /** `coatingAbsorptance`: share of the sun each coating leaves the roof absorbing, by coating id. */
  catalog_get: { args: Record<string, never>; result: { catalog: Catalog; history: CatalogChange[]; coatingAbsorptance: Record<string, number> } }
  /** Engineer. Only an admin may change `price` or `active`. New model: `id: ''`. */
  turbine_save: { args: { turbine: TurbineModel }; result: TurbineModel }
  /** Admin. New base: `id: ''`. */
  base_save: { args: { base: TurbineBase }; result: TurbineBase }
  /** Admin. New coating: `id: ''`. */
  coating_save: { args: { coating: RoofCoating }; result: { coating: RoofCoating; absorptance: number } }
  /** Engineer. Only an admin may change `price` or `active`. New fan: `id: ''`. The curve must start at 0 Pa and its flow never rise. */
  fan_save: { args: { fan: FanModel }; result: FanModel }
  measurements_list: { args: Record<string, never>; result: ModelCalibration[] }
  /** Engineer. New reading: `id: ''`. */
  measurement_save: { args: { measurement: Measurement }; result: Measurement }
  measurement_delete: { args: { id: string }; result: null }
  /** Engineer. Sets the model's correction factor to the suggested one. */
  calibration_apply: { args: { modelId: string }; result: TurbineModel }

  // --- API usage ------------------------------------------------------------
  /** Without `projectId` (all projects) it requires admin. */
  usage_get: { args: { projectId?: string | null }; result: UsageSummary }

  // --- Report ---------------------------------------------------------------
  /** Re-runs the simulation and gathers everything the report shows. */
  report_data: { args: { projectId: string }; result: ReportData }
  report_save: { args: { projectId: string; pdfBase64: string; /** False: the PDF shows no prices, and its file name says so. */ prices?: boolean }; result: { path: string; file: string } }
  report_path: { args: { projectId: string; file: string }; result: { path: string } }
  /** Keeps a video of the proposal, made by the UI, in the project's folder. */
  video_save: { args: { projectId: string; format: VideoFormat; mp4Base64: string }; result: VideoRecord }
  /** Newest first. */
  videos_list: { args: { projectId: string }; result: VideoRecord[] }
  video_path: { args: { projectId: string; file: string }; result: { path: string } }
  /** Leaves a copy of a video where the user chose. */
  video_copy: { args: { projectId: string; file: string; path: string }; result: { path: string } }

  // --- Shared links ---------------------------------------------------------
  /** Whether links can be published: the service has an address (settings) and a key (keychain). */
  share_status: { args: Record<string, never>; result: { configured: boolean; baseUrl: string; keySuffix: string | null } }
  /** Admin. Stores the organization's key in the OS keychain after trying it against the service (unless `skipTest`). */
  share_credential_save: { args: { credential: string; skipTest?: boolean }; result: { configured: boolean; suffix: string; organization: string } }
  /** Admin. */
  share_credential_test: { args: Record<string, never>; result: { organization: string } }
  /** Admin. */
  share_credential_delete: { args: Record<string, never>; result: { configured: false } }
  /** Simulates the project again and publishes a read-only link for the client. `previewJpeg` is a JPEG data URL of the 3D view. Needs network. */
  share_publish: { args: { projectId: string; options: ShareOptions; previewJpeg?: string | null }; result: ShareLink }
  /** Replaces what a link shows with the project as it is now; its address stays. */
  share_update: { args: { shareId: string; options: ShareOptions; previewJpeg?: string | null }; result: ShareLink }
  /** Links of the project, newest first; with the service reachable, with how often they were opened. */
  shares_list: { args: { projectId: string }; result: ShareLink[] }
  /** The link stops opening. Needs network. */
  share_revoke: { args: { id: string }; result: ShareLink }
}

export type CommandName = keyof Commands
