# Yuxi · Ventilation simulator for wind turbine ventilators

Desktop app (Windows and macOS) for ventilation advisors: from the photos and measurements of a site visit it builds a 3D model of the building, simulates its natural ventilation with and without wind turbine ventilators, recommends quantity, model and layout, and produces a branded PDF report with the air to renew and the carbon footprint of the ventilation, and a video of the proposal to send to the client. The UI ships in English and Spanish.

- Architecture, patterns and glossary: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- Original design (Spanish): [`Simulador de ventilación con extractores eólicos.md`](<Simulador de ventilación con extractores eólicos.md>)
- Design review, what is done and what is pending (Spanish): [`docs/REVISION_DISENO.md`](docs/REVISION_DISENO.md)

## Stack

| Layer | Technology |
| --- | --- |
| Core | Rust (`crates/yuxi-core`): domain, engine, ports and adapters, command registry |
| Desktop shell | Tauri 2 (`apps/desktop/src-tauri`): a thin wrapper that forwards UI commands to the core |
| UI | Astro (static pages) + React 19 + shadcn/ui (Radix, Tailwind CSS v4) + three.js |
| AI | Claude Messages API, with the customer's own key or through a managed proxy |
| Weather | Open-Meteo or NASA POWER, selectable in Settings |

## Requirements

- [Rust](https://rustup.rs) stable and Node.js 24.
- macOS 13 or later: Xcode command line tools (`xcode-select --install`).
- Windows: Visual Studio Build Tools (C++) and WebView2 (included in Windows 11).

```bash
npm install
```

## Everyday commands

| To | Command |
| --- | --- |
| Run the desktop app in development | `npm run app` |
| Build the installer for this OS | `npm run app:build` (output in `target/release/bundle/`) |
| Core tests: engine, reconstruction, storage, command contract | `npm run core:test` |
| Type-check every workspace against the contract | `npm run typecheck` |
| Build the desktop UI and the share service | `npm run build` (Turborepo; `apps/desktop/dist` and `apps/share/.vercel/output`) |
| Share service: tests, and its end-to-end run | `npm run share:test`, `cargo build -p yuxi-dev && npm run e2e:share` |
| End-to-end test | `npm run build && cargo build -p yuxi-dev && npm run e2e` |
| Video of a proposal, recorded and checked end to end | `npm run build && cargo build -p yuxi-dev && npm run e2e:video` |

The end-to-end test opens the built UI in an automated browser against the real core with the simulated AI (it spends no credits). It leaves screenshots in `e2e/output/`. The first run needs `npx playwright install chromium`.

To work on the UI in an ordinary browser, without Tauri:

```bash
npm run bridge -- --simulated-ai   # core over HTTP on 127.0.0.1:4517
npm run dev                        # UI on http://localhost:1420
```

Bridge flags: `--data DIR` (default `.yuxi-dev`), `--port N`, `--static DIR` (serve a built UI), `--simulated-ai`. Without `--simulated-ai` the bridge calls the real API with the key in `ANTHROPIC_API_KEY`.

## First run

1. Choose the language. On a new installation it also sets the language of the catalog and the sample data; each user can switch the interface language later.
2. Sign in as **Administrator** (no PIN at first) and set one in Settings → Users.
3. Settings → AI: choose the access mode and store the credential. It is kept in the OS keychain, never in the database.
4. Settings → Organization & branding: company identity, logo and accent colour used on every report.
5. Settings → Climate & maps: weather provider (and its key, when the provider needs one for commercial use).
6. Catalog: load prices, and measured curves when available. Until then curves are provisional and every result says so.
7. To see the whole flow without photos or a key: Projects → "Sample project".

## Guide for clients

`https://<address of the shared links>/guia` (`/guide` in English) explains to a client how Yuxi calculates, what each figure of the study means and how far to trust it, with a worked example. Every shared link leads to it from its summary.

## Site visit form

`https://<address of the shared links>/visita` is a form for the phone with everything Yuxi asks about a building: location (from the phone's GPS), use, measurements, roof, walls, openings, heat sources in watts, installed fans, thermal pictures with their point and temperature, photos to take, client authorization and notes. It works without signal and keeps the answers on the phone. At the end it makes a `.yuxi` file that opens with Projects → Import, with the 3D model already built; what was not measured arrives as a question to confirm. It also prints the list, blank or filled. The client report shows the thermal pictures with their point and temperature, the hottest first; the notes of the visit stay with the advisor.

## Keyboard

`Ctrl/Cmd+K` opens the command palette (every destination and every action of the current screen); `?` lists the shortcuts active on the current screen. Shortcuts are registered in one place (`apps/desktop/src/lib/shortcuts.ts`), which feeds both.

## Where the data lives

Everything stays on the user's computer; only photos leave it, to the Claude API, when an analysis is requested, and the site coordinates, to the weather provider, when the climate is downloaded.

| OS | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/co.yuxi.simulador/` |
| Windows | `%APPDATA%\co.yuxi.simulador\` |

Inside: `yuxi-v2.db` (SQLite) and `projects/<id>/` with photos, reports and videos. A project moves to another computer with Export and Import (`.yuxi` file). Data from the first prototype (`yuxi.db`, `proyectos/`) is left untouched and is not migrated.

## Layout

```
crates/yuxi-core/   Core: all calculation, storage and network calls. No UI.
  domain/             Pure types and rules
  engine/             Flow network, flow field, recommendation, layout strategies, calibration
  ports/              Traits for AI, weather, elevation, secrets, repositories
  adapters/           Claude API, simulated AI, Open-Meteo, NASA POWER, keychain, SQLite
  services/           Reconstruction, photo import, simulation, first-run seeding
  app/                Core, command registry, one command module per feature
crates/yuxi-dev/    HTTP bridge for development and tests. Not shipped.
apps/desktop/       Desktop app
  src/pages/ layouts/ Astro pages; each mounts one React screen
  src/components/     shell (sidebar, palette, status bar) and the shadcn primitives only this app draws
  src/features/       One folder per feature
  src/lib/ stores/    api (Tauri IPC or dev bridge), shortcuts, save queue; session, project and catalog stores
  src-tauri/          Tauri shell
apps/share/         Shared links: the page a client opens and the API the app publishes to (Vercel)
packages/ui/src/    What both apps draw with, in source form; imported as `@yuxi/ui/...`
  components/         ui (shadcn primitives both apps draw), fields, viewport overlays
  features/           viewer3d (the 3D view), the roof plan, scenario and air-path labels
  lib/                Contract (types.ts, commands.ts), units, formats, key names
  i18n/               UI dictionaries (en, es) and core message catalogs
  stores/             The language, units and theme in use
e2e/                End-to-end tests
```

The JavaScript side is an npm workspace (`apps/*`, `packages/*`) whose tasks run through Turborepo; the Rust side is a Cargo workspace. `packages/ui` holds only what the page of a shared link uses as well; what only the desktop app uses lives in `apps/desktop/src` (see `docs/ARCHITECTURE.md`). The UI talks to the core only through `Core::dispatch(command, args)`; `packages/ui/src/lib/commands.ts` is the typed map of every command.

## Installers

`.github/workflows/installers.yml` runs on GitHub Actions. Run it by hand (Actions → Installers → Run workflow) to get the Windows x64 installer (`yuxi-windows-x64`: NSIS `.exe` in Spanish and English, plus `.msi`); tick **macos** to also get the universal `.dmg`. A pushed `v*` tag builds both. Before publishing the artifact, the Windows job installs the `.exe` silently, starts the app, checks that it stays up and creates `%APPDATA%\co.yuxi.simulador\yuxi-v2.db`, and keeps a screenshot (`yuxi-windows-screenshot`). The first run (Yuxi 0.2.0, November 2026) passed: the installer set up the app, it opened and created its database. Without certificates the installers are unsigned and the OS warns on install; signing is configured as described in the [Tauri distribution guide](https://v2.tauri.app/distribute/).
