# Yuxi shared links

The page a client opens when an advisor shares a project with a link, and the API the desktop app publishes to. Astro (server-rendered) with a Hono API under `/api`, Neon Postgres through Drizzle for the records and a private Vercel Blob store for the files. Deployed on Vercel.

It is the `@yuxi/share` workspace of the repository (`npm install` at the root installs it) and draws with the same components as the desktop app: the UI package (`packages/ui`, imported as `@yuxi/ui/...`), which holds only what this page uses too.

## How a link works

1. The desktop core builds a **snapshot** of the project, field by field (`crates/yuxi-core/src/services/share.rs`): results, the open proposal, the building's geometry. Contact details, photos, notes and open questions never leave the computer.
2. It sends it here with the organization's key: `POST /api/v1/shares`, one `PUT` per file (each under 4 MB), then `POST …/publish`. Nothing shows until that last call.
3. The service answers with the address, `https://<site>/s/<token>`, and keeps only a hash of the token. The desktop app stores the address.
4. The client opens it. `src/pages/s/[token].astro` checks the link on every request (expired, revoked, PIN) and hands the snapshot to the viewer (`src/viewer/`).

A link can be replaced (same address, new revision), expire, ask for a PIN (5 wrong attempts lock it for 15 minutes) and be revoked (its files are deleted).

## The guide for clients

`/guia` and `/guide` (`src/pages/guia.astro`, `src/pages/guide.astro`, `src/guide/`) explain in plain language how Yuxi calculates and what each figure of a study means. The summary of every shared link leads to it. It is a static page without scripts, the same for every project, so it holds nothing of a client.

- `texts.ts` holds the words in both languages. The example is the sample project of the core with the first alternative it recommends: `npm run e2e:share` fails when the engine gives other figures.
- The pictures are the 3D view of a shared link of that same project. Take them again when the figures of the example or the look of the view change.

## The site visit form

`/visita` (`src/pages/visita.astro`, `src/visit/`) is a static page with no server behind it. The advisor fills it on the phone, at the building, and it hands over a `.yuxi` archive for the Import button of the desktop app.

- `visit.ts` holds the answers and their conversion to a `Project` and a `BuildingModel`. Whatever was not measured is assumed as the core would and marked, so the app asks for it. The defaults per use and the typical openings mirror the core (`domain/catalog.rs`, `services/reconstruction.rs`): change both together.
- `archive.ts` writes the archive (`crates/yuxi-core/src/adapters/sqlite/archive.rs` reads it).
- Answers live in `localStorage` and thermal pictures in IndexedDB (`photo-store.ts`), only on that phone. The original of each picture travels untouched, because thermal cameras write their readings inside the file.
- `public/visita-sw.js` keeps the page to open it without signal. It answers only under `/visita`.

## Commands

| To | Command (from the repository root) |
| --- | --- |
| Run it locally, everything in memory | `SHARE_STORE=memory SHARE_DEV_KEY=dev-key-0123456789-abcdefghij npm run share:dev` |
| Tests: the API in memory, the Postgres store on PGlite | `npm run share:test` |
| Type-check | `npm run typecheck -w @yuxi/share` |
| End-to-end: the real core publishes, a phone-sized browser opens the link | `cargo build -p yuxi-dev && npm run e2e:share` |
| End-to-end: a phone-sized browser fills the visit form and the real core imports its file | `cargo build -p yuxi-dev && npm run share:build && npm run e2e:visit` |
| New migration after changing `src/server/db/schema.ts` | `npm run db:generate -w @yuxi/share` |

`astro dev` detaches; stop it with `npx astro dev stop` inside `apps/share/`.

## Deploying on Vercel

1. Create a Vercel project from this repository with **Root Directory** `apps/share`. Its `vercel.json` installs the workspace from the repository root, builds only this app with Turborepo (`turbo run build --filter=@yuxi/share`) and skips the deployment when a commit touches neither this app nor the UI package (`turbo-ignore`). The desktop app and the Rust crates are never deployed.
2. Add storage from the Vercel Marketplace, connected to the project:
   - **Neon** (Postgres): sets `DATABASE_URL`.
   - **Blob**, a store with **private** access: sets `BLOB_STORE_ID` (or `BLOB_READ_WRITE_TOKEN`).
3. Set `SHARE_COOKIE_SECRET` to a long random string (`openssl rand -base64 48`). Optionally `SHARE_PUBLIC_URL`, when links must use a custom domain rather than the deployment's own address.
4. Create the tables: `DATABASE_URL=… npm run db:migrate -w @yuxi/share`.
5. Create the organization and note its key: `DATABASE_URL=… npm run org:create -w @yuxi/share -- "Company name"`.
6. In Yuxi, as an administrator: Settings > Sharing. Enter the address of the deployment, save, then the key.

A commercial product needs a Vercel plan that allows commercial use (the Hobby plan does not).

## Environment

See `.env.example`. With `SHARE_STORE=memory` nothing else is needed: one organization exists, with the key in `SHARE_DEV_KEY`.
