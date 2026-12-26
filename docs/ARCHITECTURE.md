# Yuxi architecture

Yuxi is a desktop app (Tauri 2) that models a building from site photos and measurements, simulates its natural ventilation and its heat with and without what the company sells (wind turbine ventilators and thermal roof paint), recommends a turbine layout, keeps several proposals per project and produces a client report.

Code, identifiers, comments and developer docs are in English. The UI ships in English and Spanish. Business documents for the Colombian customer (`docs/REVISION_DISENO.md`, the original design document) stay in Spanish.

## Principles

1. **The core owns the truth.** All calculation, storage and network calls live in the Rust core. The UI holds no domain logic it cannot re-request.
2. **The core is locale- and unit-agnostic.** It computes in metric units and returns message *keys* with raw parameters. Translation and unit conversion happen only in the UI.
3. **One typed boundary.** `packages/ui/src/lib/types.ts` (payloads) and `packages/ui/src/lib/commands.ts` (command map) are the contract. The core serializes exactly those shapes: camelCase fields, snake_case enum values.
4. **Depend on ports, not vendors.** Claude, the weather service, the keychain and SQLite sit behind traits, so each can be swapped, mocked or offered in more than one flavour.
5. **Features are vertical slices.** A feature can be added by registering commands in the core and adding a folder in the UI, without editing a central file that knows about everything.

## Repository layout

Two workspaces share the repository: an npm one (`apps/*`, `packages/*`) whose tasks run through Turborepo, and a Cargo one for the Rust side.

```
apps/
  desktop/           The desktop app: its screens, shell and stores (src/), and the Tauri shell (src-tauri/)
  share/             Shared links: the page a client opens and the API the desktop app publishes to; and the site visit form. Deployed on Vercel
packages/
  ui/                What both apps draw with, in source form: 3D viewer, design system, dictionaries and the contract with the core
crates/
  yuxi-core/         All calculation, storage and network calls
  yuxi-dev/          HTTP bridge for development and tests. Not shipped
e2e/                 End-to-end tests of the desktop app, of a shared link, of the site visit form and of the video of a proposal
```

- **A source package.** `packages/ui` is not built on its own: each app compiles it with its own bundler. Everything names it `@yuxi/ui/...`, its own files included; the alias points at `packages/ui/src` in the Astro and TypeScript configuration of each app. In the desktop app, `@/...` is the app's own `src`.
- **What the package holds.** Only what the page of a shared link reaches from its own imports: the 3D viewer, the roof plan, the components those draw with, the dictionaries, units, formats and types. The one exception is `lib/commands.ts`, which only the desktop app uses and stays beside `lib/types.ts` because a core test reads it. Whatever only the desktop app uses lives in `apps/desktop/src`, under the same folder names (`components/ui`, `features/proposal`, `lib`, `stores`): a file moves to the package the day the share page needs it.
- **Nothing of the desktop in the package.** The package never imports from an app, so the share page carries no Tauri bridge, no session and no shortcut registry. Where shared code needs something only one app has, the app hands it over: the language, units and theme go into `stores/preferences`, and the workspace gives a viewport the whole screen and a place for its keys through `components/viewport`.
- **Dependencies** are declared by the workspace whose source imports them: Tauri, jsPDF, Leaflet and the palette belong to `apps/desktop`; three.js to the package.
- **Tasks.** `npm run build`, `typecheck` and `test` at the root run every workspace through Turborepo, in dependency order and cached. Rust is outside that cache: Cargo has its own.
- **Deployment.** Only `apps/share` runs on a server. Its `vercel.json` installs from the root, builds with `turbo run build --filter=@yuxi/share` and skips deployments that touch neither it nor `packages/ui`.

## Core (`crates/yuxi-core`)

```
src/
  domain/          Pure types and rules. No I/O, no clock, no globals.
    building.rs      BuildingModel, geometry, heat sources (movable boxes), ceiling grilles, validation -> Vec<Finding>
    project.rs       Project, Scenario, Proposal (several per project: drafts and one final), Parameters
    catalog.rs       TurbineModel (curve, suction), TurbineBase, RoofCoating (thermal paint), ACH ranges, material properties
    climate.rs       Climate, monthly summaries, scenario generation
    photo.rs         Photo, quality, capture guide
    message.rs       Message { key, params }, AppError
    settings.rs      Settings, Branding, Preferences, User, Role
  engine/          Numerical code. Depends only on domain.
    physics.rs       Air density, wind profile, pressure coefficients, heat of a hot surface
    network.rs       Level 1: flow network, mass and energy balance
    roof.rs          The roof as a heat source: its two faces, coatings, calibration to a measured temperature
    flow_field.rs    Level 2 (simplified): potential flow + temperature transport on voxels
    recommend.rs     Quantity search, inlet check, louver placement
    supply.rs        Supply fans: footprint on the wall, how many reach the target
    air_balance.rs   Air to renew: what comes in, goes out and is missing; what to do first (open, then blow in)
    carbon.rs        Electricity and carbon footprint of the powered fans in a year
    layout/          Strategy pattern: one LayoutStrategy impl per file (ridge, uniform, heat_sources, away_from_inlets)
    calibration.rs   Field measurements -> correction factor
  ports/           Traits the application needs from the outside world.
    ai.rs            AiGateway: send a vision request, test a credential
    weather.rs       WeatherProvider: hourly series for a coordinate and year
    elevation.rs     ElevationProvider
    geocoding.rs     PlaceNames (place and municipality of a coordinate)
    links.rs         LinkResolver: follows a shared map link
    share.rs         ShareService: the service that hosts the links clients open
    secrets.rs       SecretStore
    repository.rs    ProjectRepository, PhotoRepository, ModelRepository, CatalogRepository, UsageRepository, UserRepository, SettingsRepository
  adapters/        Implementations of the ports.
    anthropic.rs     AiGateway over the Claude Messages API (BYOK key or managed proxy + licence token)
    simulated_ai.rs  Recorded responses (feature `simulated-ai`), for tests and the dev bridge
    open_meteo.rs    WeatherProvider + ElevationProvider
    nasa_power.rs    WeatherProvider (free for commercial use, coarser grid)
    http_links.rs    LinkResolver over HTTP (Google Maps short links)
    nominatim.rs     PlaceNames over OpenStreetMap's Nominatim (one request at a time, with attribution)
    share_http.rs    ShareService over HTTP (the `apps/share` app); share_memory.rs for tests and the dev bridge
    keychain.rs      SecretStore over the OS keychain; in-memory variant for tests
    sqlite/          Repositories over rusqlite, schema migrations, project archive (.yuxi)
  services/        Use cases that orchestrate domain, engine and ports.
    reconstruction.rs  Photo analysis + fusion, cost estimate, job progress
    photo_import.rs    Decode, orient, resize, quality check
    simulation.rs      Run scenarios with a proposal's measures, compare proposals, build report data
    map_link.rs        Read the site's coordinates out of a Google Maps link
    share.rs           Build the snapshot a shared link shows, field by field
    seeding.rs         First-run catalog, admin user, sample project (localized)
  app/
    core.rs          Core: holds repositories, providers, session, jobs. `Core::dispatch(name, args)`
    registry.rs      Command registry: name -> handler + minimum role
    commands/        One file per feature; each exposes `register(&mut Registry)`
```

### Patterns

| Pattern | Where | Why |
| --- | --- | --- |
| Ports and adapters (hexagonal) | `ports/`, `adapters/` | Swap or add vendors (a second weather source, a managed AI proxy) without touching use cases. Tests run on in-memory adapters. |
| Command + registry | `app/registry.rs`, `app/commands/*` | Each feature registers its commands with a required role. The dispatcher is a lookup, not a growing `match`. Authorization lives in one place. |
| Strategy | `engine/layout/`, weather providers, AI modes | A new turbine layout or provider is a new type implementing a trait, selected by a setting. |
| Repository | `ports/repository.rs`, `adapters/sqlite/` | Storage details stay out of the use cases; a sync backend can later implement the same traits. |
| Factory | `adapters::providers(settings)` | Builds the active weather provider and AI gateway from settings. |
| Structured messages | `domain/message.rs` | The core emits `Message { key, params }`; no display text crosses the boundary. |
| Observer (job progress) | `services/reconstruction.rs` | The reconstruction reports progress through a `ProgressSink` trait that the app implements to persist analyses and update job state. |

### Messages and errors

- A `Message` is `{ key, params }`. Keys are dot-separated and namespaced by origin: `error.*`, `finding.*`, `engine.*`, `recommend.*`, `report.*`, `recon.*`.
- `AppError` has a `code` (`validation`, `not_found`, `forbidden`, `budget_exceeded`, `network`, `ai`, `storage`, `io`, `internal`), a message key, parameters and an English fallback string.
- Parameters are raw values in metric units. Templates name the unit so the UI can convert: `{wind:speed_ms}`, `{area:area_m2}`, `{height:length_m}`, `{flow:flow_m3h}`, `{temp:temp_c}`, `{cost:usd}`, `{n}`.
- The catalogs live in `packages/ui/src/i18n/messages/en.json` and `es.json` (flat `key -> template`). A core test fails if the core can emit a key missing from either file.
- Text written by Claude (questions, summaries, photo descriptions) is requested in the signed-in user's language.

### Monetization hooks already in the design

- **AI access** is an `AiGateway` port with two modes: `byok` (the customer's own Claude API key, sent straight to Anthropic) and `managed` (requests go to a vendor-run proxy authorised by a licence token, so usage can be metered and billed).
- **White label**: `Settings.branding` (company identity, logo, accent colour, footer) is applied to every report.
- A licence/entitlement check would be one more port (`LicenseProvider`) consulted by the command registry before feature-gated commands.

## UI (`packages/ui`, `apps/desktop`)

Astro builds a static multi-page site that Tauri serves. Each page is a thin `.astro` file that mounts one React screen with `client:only="react"`; the screen renders inside the `AppShell`. shadcn/ui (Radix + Tailwind CSS v4) provides the primitives.

```
apps/desktop/src/    The desktop app's own source (`@/...`)
  pages/             index (projects), project, catalog, calibration, usage, settings
  layouts/           AppLayout.astro: document shell, theme bootstrap
  styles/            app.css: the package's tokens plus this app's classes; shell.css: the fixed shell, whose document never scrolls
  components/
    ui/              shadcn/ui primitives only this app draws (dialog, sidebar, command, tabs, ...)
    shell/           AppShell, sidebar, command palette, shortcuts dialog, status bar, sign-in, first-launch language
  features/          One folder per feature: projects, workspace, site, photos, model-editor, climate,
                     simulation, proposal, air, report, share, catalog, calibration, usage, settings
  lib/
    api.ts           call<K>(command, args): Tauri IPC or dev bridge
    shortcuts.ts     Shortcut registry
    save-queue.ts    Debounced saves that flush before navigation
  stores/            zustand stores: session, project, catalog
packages/ui/src/     What the share page draws with too (`@yuxi/ui/...`)
  styles/            globals.css: Tailwind + design tokens, fonts
  components/
    ui/              shadcn/ui primitives both apps draw (button, table, tooltip, popover, select, ...)
    fields/          Field, NumberField, QuantityField (unit-aware), IconButton, etc.
    viewport.tsx     Overlays drawn over a viewport, and what its host offers it (whole screen, keys)
  features/
    viewer3d/        The 3D view
    proposal/        RoofPlan
    simulation/      labels: names of scenarios and air paths
  lib/
    types.ts         Payload contract
    commands.ts      Command map
    units.ts         Metric <-> user units
    keys.ts          How a key press is named and shown
  i18n/
    index.ts         useT(), number/date formatting
    locales/en|es/   UI strings, one module per feature
    messages/        Core message catalogs
  stores/            preferences: the language, units and theme in use
```

shadcn has a `components.json` in each place: `npx shadcn add` run in `apps/desktop` adds a primitive to the app, run in `packages/ui` to the package.

- **State**: the core is the source of truth. Stores cache the last bundle returned by a command; mutations go through a serial queue so the newest read always wins.
- **i18n**: `useT('namespace')` returns a typed `t(key, params)`. English is the reference; the Spanish dictionary must have the same shape (checked by the compiler).
- **Units**: `QuantityField` and `useUnits()` convert between the core's metric values and the user's preference.
- **Keyboard**: every action is reachable from the command palette (Ctrl/Cmd+K); the shortcut registry (`lib/shortcuts.ts`, desktop only) feeds both the palette and the help dialog (`?`). The 3D view declares its keys with `useViewportKeys`: in the workspace they join the registry, on the share page the view listens for them itself. The registry keeps single keys out of text fields and open overlays, leaves native undo and clipboard keys to the field being typed in, and tries a pending sequence (`g c`) before a single key.
- **Saving**: form data auto-saves through `useDraft`; organization-wide forms (settings, catalog datasheets) save explicitly and register with `useUnsavedChanges`, so Ctrl/Cmd+S saves them and leaving the page asks first.
- **First launch**: the shell asks for the language before the first `app_info`, because that call seeds the installation in that language.
- **Layouts**: project steps use `StepScroll` (forms) or `StepSplit` (viewport plus a resizable inspector) from `features/workspace/layout.tsx`. `StepSplit` is the host of its viewport (`ViewportHostProvider`).
- **Preferences**: the session store loads and saves the signed-in user's language, units and theme, and keeps them in the package's `stores/preferences`, where `useT`, `useUnits` and `useMessage` read them.

## Shared links (`apps/share`)

An advisor can publish a read-only page of a project for the client. It needs a service, the only part of Yuxi that is not on the user's computer: `apps/share`, an npm workspace deployed on Vercel (Astro rendered on the server, a Hono API under `/api`, Neon Postgres through Drizzle, a private Vercel Blob store). See `apps/share/README.md`.

- **The core still owns the truth.** `services/share.rs` builds a `ShareSnapshot`: the results already computed by the engine plus what the page needs to draw them. The page computes nothing, so a link published by an older app keeps opening after the service is updated (`schemaVersion`).
- **Nothing private travels.** The snapshot is assembled field by field from the report data; the whole `Project` is never sent. A core test fails if a contact detail, a note, a photo label or a question shows up in it. Prices and the other proposals travel only when the advisor includes them.
- **The link is the secret.** The service stores a hash of the token, so the address exists only in the client's hands and in the installation's SQLite (`shares` table). A link can carry a PIN, expires, can be replaced under the same address (revisions that switch in one step) and can be revoked. A project with links still open cannot be deleted.
- **One UI.** The page draws with the desktop UI's own components (`Viewer3D`, `RoofPlan`, the dictionaries and the unit formatting), imported from the UI package (`@yuxi/ui/...`). The package is exactly what this page reaches, so nothing of the desktop app (Tauri bridge, session, screens) is in what the client downloads; the page sets the language and units itself, in `stores/preferences`.
- **A document, not a shell.** The desktop app is a fixed shell whose panels scroll; that rule (`html, body { overflow: hidden }`) lives in `apps/desktop/src/styles/shell.css`, not in the UI package's `globals.css`, which this page imports for the design tokens. The 3D view is mounted with `scrollsWithPage`: a wheel turn or a vertical swipe that starts on it keeps moving the page, and zoom is a pinch or the wheel with Ctrl/Cmd held. `e2e/share-link.mjs` scrolls with a real wheel and a real touch gesture, because `scrollIntoView` moves a document that a person cannot.
- **A guide for clients in the same site.** `/guia` (`/guide` in English) explains how the figures are calculated and what each one means; the summary of a link leads to it. It is static and says nothing of any project. Its worked example is the sample project, and `e2e/share-link.mjs` compares it with what the engine gives, so it cannot fall behind a change in the calculation.
- **The site visit form is part of the same deployment, not of the service.** `/visita` is a static page that keeps its data on the phone and hands over a `.yuxi` archive, so a visit enters through `project_import` like any other project and the core needs no second way in. Thermal pictures are photos with the shot `thermal` and a `ThermalPoint` (place and reading); `photo_update` keeps them out of the AI analysis, which false colours would mislead. The report lists them apart (`ReportData.thermal_photos`) and the PDF draws them at 640 px, so it stays small enough to attach to a client link. The notes of the visit arrive as a `Question` marked `internal`, which the report leaves out.
- The key that authorizes publishing belongs to the organization and lives in the OS keychain (`ports/secrets.rs`, `SHARE_KEY`); the address of the service is `Settings.share.base_url`.

## Testing

- `cargo test -p yuxi-core`: engine checks against the hand calculations of the design document, reconstruction against recorded AI responses, storage round trips, the command contract.
- `npm run typecheck`: every workspace (the UI package and both apps) against the contract.
- `npm run e2e`: Playwright drives the built UI against the real core through the dev bridge (`crates/yuxi-dev`) with the simulated AI.
- `npm run share:test`: the sharing service through its HTTP face with storage in memory, and its Postgres store on PGlite with the real migration.
- `npm run e2e:share`: the real core publishes over HTTP to the web app and a phone-sized browser opens the link.
- `npm run e2e:visit`: a phone-sized browser fills the site visit form, also without network, and the real core imports the file it makes.
- `npm run e2e:video`: records the video of a proposal in both formats and checks the files as a player reads them: shape, length, moments and music. It needs a browser that encodes H.264; `E2E_BROWSER=chrome` or `msedge` uses the installed one.

## Glossary (legacy Spanish -> English)

| Spanish | English | Notes |
| --- | --- | --- |
| recinto | building / envelope | `BuildingModel.envelope` holds the dimensions |
| cubierta, cumbrera, alero | roof, ridge, eave | |
| dos aguas, un agua, arco, plana | gable, mono_pitch, arched, flat | |
| muro medianero | party wall | |
| abertura | opening | |
| ventana, puerta, portón, rejilla, celosía | window, door, gate, louver, lattice | |
| antepecho | sill height | |
| anjeo, reja | insect screen, security bars | |
| cielo raso, entretecho | ceiling, attic | |
| rejilla de cielo raso | ceiling grille | drawn one by one, with a size and a place on the plan |
| extractor eólico, garganta, cuello | wind turbine (ventilator), throat, neck | |
| renovaciones por hora | air changes per hour (ACH) | |
| efecto chimenea | stack effect | |
| asesor, ingeniero, administrador | advisor, engineer, admin | |
| toma (guía de captura) | shot (capture guide) | |
| tope de costo | AI budget | |
| escenario de diseño | design scenario | |
| máxima pico del día, promedio día y noche | peak of the day, day and night average | `ScenarioKind::DayNight` is the second one |
| propuesta | proposal | |
| fibrocemento, zinc, termoacústica, barro, losa | fiber_cement, metal, insulated_panel, clay_tile, concrete_slab | |
| pintura térmica | roof coating (thermal paint) | `RoofCoating` in the catalog, `Proposal.roof_coating` |
| mano de obra | labor | `includes_labor` and `labor_price` in the catalog, `Proposal.includes_labor`, `LaborQuote` |
| propuesta final, borrador | final proposal, draft | `ProposalStatus`; one final per project at most |
| volumen a renovar, aire que falta | volume to renew, missing flow | `AirFlows` |
| ventilador del sitio invertido, suspendido | installed fan turned around, suspended | `Proposal.installed_fans`, `InstalledFanUse` |
| extractor que trabaja al revés | reversed air | `SimResult.reversed_m3h`: comes in through a turbine, does not count as renewed |
| huella de carbono, huella evitada | carbon footprint, avoided footprint | `FanEnergy` |
| fuente / sección de calor (cubo rojo) | heat source | a movable box with a power or a measured temperature |

## Core notes

Where the core ended up different from the layout above, and why:

- `domain/ai.rs` (new) holds what `domain/` needed about the AI: models and prices, usage records, the cost estimate and the state of a reconstruction job.
- `clock.rs` (new, crate root) is the only place that reads the system clock; domain functions take the timestamp as an argument.
- `Terrain` and `Shelter` live in `domain/project.rs` (the engine reads them from there), and `Measurement` in `domain/catalog.rs`; `engine/calibration.rs` only computes.
- `engine/layout/scored.rs` is the helper the `heat_sources` and `away_from_inlets` strategies share (best-scored grid points at a minimum spacing). The strategy trait is `engine::layout::Layout`; `LayoutStrategy` is the enum of the contract that selects it.
- `ports/mod.rs` declares `ProviderFactory` (AI gateway, weather and elevation providers built from `Settings`); `adapters::LiveProviders` is the production factory and `adapters::simulated_ai::SimulatedProviders` the one for tests and the dev bridge.
- `ports/repository.rs` also declares `ProjectArchive` (the `.yuxi` export/import) and the `Repositories` bundle `adapters::sqlite::open` returns. Simulations and reports are part of `ProjectRepository`; measurements, of `CatalogRepository`.
- `adapters/sqlite/` is one `SqliteStore` implementing every repository trait, one file per trait. Database `yuxi-v2.db`, project files under `projects/<id>/`. Schema changes are a list of migrations applied by `PRAGMA user_version`.
- `services/reconstruction.rs` owns the prompts and JSON schemas (`PROMPT_VERSION`); `adapters/anthropic.rs` only transports the request (BYOK or managed).
- **Several proposals.** `Project.proposals` holds every option; `active_proposal_id` names the one open in the editor, which is the one `simulate`, `flow_field` and `report_data` use. `Project::from_stored` reads the documents written when a project had a single `proposal`. `services::simulation::compare` simulates all of them side by side (`proposals_compare`).
- **Peak and average temperature.** The three default scenarios use the mean of each day's highest temperature in their month (the peak of the day) and the midday sun. `scenarios_day_night` includes beside them the average of the 24 hours (`ScenarioKind::DayNight`): temperature and wind of the day and the night weighted by their hours, and a third of the midday sun (`DAILY_SOLAR_SHARE`, measured in NASA POWER). It is one more scenario and never replaces the peak: the report and the link give both by name (`peakAndAverage`), so that a client does not take the average for the hottest hour. Marked as the design scenario, everything is sized with it. A new climate or month keeps it.
- **Heat from measurements.** A heat source without a power but with a measured surface temperature releases what `physics::surface_heat_w` gives for its box (convection plus radiation), found together with the indoor temperature. A temperature measured on top of the roof makes `engine::roof::calibrate` look for the solar absorptance that reproduces it in the design scenario; every run of the project then uses that absorptance instead of the one of the roof's tone.
- **Thermal paint.** A `RoofCoating` is entered by the surface-temperature drop of its field test (roofing, tone and sun of the test). `engine::roof::coating_absorptance` turns that into the absorptance of the painted roof, so its effect on another roof follows that roof's own tone, sun and wind. Every `SimResult` reports the roof as a heat source (`roof`: outer face, inner face, heat sent down).
- **Air in through the turbines.** The network solves each placed turbine on its own (`PathResult.unit_flows_m3h`), because the ones lower on the slope let air in while the ones on the ridge still take it out. The flow field draws each as it works: a source or a sink at its place, marked with `FlowPoint.roof`. The 3D view shows that air coming down from the outside through the turbine, and keeps some particles there (`ENTER_PER_INLET`) so that a small flow spread over many turbines still shows at each.
- **Fans already on site.** A proposal can stop the powered fans of the model or turn around the exhaust ones of a wall (`Proposal.installed_fans`); the model itself stays as surveyed, so today's situation does not change. `Proposal::building` gives the building as the proposal leaves it, and everything that solves the proposal starts from it. A turned fan keeps its flow; those on the roof can only be stopped, as they would bring in the air the roof heats. `air_balance` tries both with the design scenario (`AirAdvice.installed`) and names the better one before suggesting anything to buy. In two phases the change comes with the first one.
- **Labor.** Turbines, wall fans and the thermal paint can bring the price of installing them (per unit, or per m² of paint); a turbine's covers its base. `services::simulation::labor_quote` adds it only to a proposal with `includes_labor`, and lists apart the products that have no labor price, so that the quote says what it does not cover. Labor is part of the prices: a report or a link without prices carries none of it. In a proposal in two phases both have it or none does.
- **Video of a proposal.** The report step records a film of the active proposal (`apps/desktop/src/features/report/video/`), horizontal or vertical, with the figures of the report data and never a price. `story.ts` decides what is said and which way the camera goes from what the proposal has (turbines, paint, fans, louvers, fans on site turned around) and what the simulation gives, so the words follow the figures even when they are bad; `timeline.ts` says when; `scene.ts` draws the building with the scene of the 3D view, `camera.ts` flies over it and `page.ts` puts the letters and the cards on top. `record.ts` hands each frame to the H.264 encoder of the system (WebCodecs), not in real time, and `mp4.ts` writes the file with the music, already in AAC (`soft-music.aac`, composed by `soft-music.py`: no licence to pay). The core keeps the files in `projects/<id>/videos/` and lists what the folder holds (`app/commands/video.rs`); like the PDF reports, they do not travel in a `.yuxi` archive.
- **Styles in the installed app.** Tauri adds a nonce to the `style-src` of the policy in `tauri.conf.json`, and with one the browser ignores `'unsafe-inline'`: a `<style>` that a library adds by script works in a browser and in development, and is blocked in the installed app. Such a library has its sheet imported in `apps/desktop/src/styles/app.css` (the toasts do).
- **Air to renew.** `air_balance` runs the design scenario and gives the volume, the flow the target needs, what comes in and goes out by kind of path and what is missing. Air that comes in through a turbine (`reversed_m3h`, when powered fans take out more than the openings let in) is not renewed air: it does not count in the air changes, and the balance is not good until it is gone. `engine::air_balance::advise` tries the openings fully open and then louvers on the free walls; only when that is not enough does it advise supply fans, and it always gives how many would do it. `supply_fans_size` uses the same criterion, so both agree.
- **Carbon footprint.** `engine::carbon` counts only the electricity of the powered fans over the hours of `Parameters.operation`, at the emission factor of the Colombian grid (UPME, its resolution named in the file: update it each year). A fan without a data sheet is estimated from its flow. The air no powered fan moves is also given as the footprint fans would have for moving it.
- **Ceiling grilles.** `Ceiling.grilles` lists the grilles drawn one by one (centre and size on the plan). `Ceiling::grille_area()` is their sum, or the total typed by hand while none is drawn; the network joins the room and the attic through that area, and the flow field takes the air out of the room at each grille in proportion to its size.
- **Turbine spin and full screen (UI).** The 3D view turns each head at `spinRadPerS` (`features/viewer3d/spin.ts`): a tip-speed ratio times the wind at turbine height of the scenario, times the engine's `spin_fraction` (zero below the start-up wind). The stage eases between speeds, so changing scenario speeds the heads up or lets them coast down. `StepSplit` can expand its viewport over the whole window (`useViewportExpansion`, offered to the view through `components/viewport`) and asks the window for full screen (`lib/fullscreen.ts` in the desktop app; in the desktop app through the `core:window:allow-set-fullscreen` permission).
- A stored simulation of another `ENGINE_VERSION` is not returned in the bundle: the UI simulates again.
- The English message catalog is compiled into the core (`include_str!` of `packages/ui/src/i18n/messages/en.json`) to render the fallback text of errors, so it cannot drift from what the UI shows.
- First run: the first `app_info { locale }` seeds an empty installation (admin, catalog) in that language. No other command seeds, so until then there is no user to sign in as.
