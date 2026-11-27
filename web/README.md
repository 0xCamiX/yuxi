# Yuxi shared links

The page a client opens when an advisor shares a project with a link, and the API the desktop app publishes to. Astro (server-rendered) with a Hono API under `/api`, Neon Postgres through Drizzle for the records and a private Vercel Blob store for the files. Deployed on Vercel.

It is a workspace of the repository (`npm install` at the root installs it) and draws with the desktop UI's own components (`../src`, alias `@`).

## How a link works

1. The desktop core builds a **snapshot** of the project, field by field (`crates/yuxi-core/src/services/share.rs`): results, the open proposal, the building's geometry. Contact details, photos, notes and open questions never leave the computer.
2. It sends it here with the organization's key: `POST /api/v1/shares`, one `PUT` per file (each under 4 MB), then `POST …/publish`. Nothing shows until that last call.
3. The service answers with the address, `https://<site>/s/<token>`, and keeps only a hash of the token. The desktop app stores the address.
4. The client opens it. `src/pages/s/[token].astro` checks the link on every request (expired, revoked, PIN) and hands the snapshot to the viewer (`src/viewer/`).

A link can be replaced (same address, new revision), expire, ask for a PIN (5 wrong attempts lock it for 15 minutes) and be revoked (its files are deleted).

## Commands

| To | Command (from the repository root) |
| --- | --- |
| Run it locally, everything in memory | `SHARE_STORE=memory SHARE_DEV_KEY=dev-key-0123456789-abcdefghij npm run web:dev` |
| Tests: the API in memory, the Postgres store on PGlite | `npm run web:test` |
| Type-check | `npm run typecheck -w web` |
| End-to-end: the real core publishes, a phone-sized browser opens the link | `cargo build -p yuxi-dev && npm run e2e:web` |
| New migration after changing `src/server/db/schema.ts` | `npm run db:generate -w web` |

`astro dev` detaches; stop it with `npx astro dev stop` inside `web/`.

## Deploying on Vercel

1. Create a Vercel project from this repository with **Root Directory** `web`. Vercel detects Astro and installs the workspace from the repository root.
2. Add storage from the Vercel Marketplace, connected to the project:
   - **Neon** (Postgres): sets `DATABASE_URL`.
   - **Blob**, a store with **private** access: sets `BLOB_STORE_ID` (or `BLOB_READ_WRITE_TOKEN`).
3. Set `SHARE_COOKIE_SECRET` to a long random string (`openssl rand -base64 48`). Optionally `SHARE_PUBLIC_URL`, when links must use a custom domain rather than the deployment's own address.
4. Create the tables: `DATABASE_URL=… npm run db:migrate -w web`.
5. Create the organization and note its key: `DATABASE_URL=… npm run org:create -w web -- "Company name"`.
6. In Yuxi, as an administrator: Settings > Sharing. Enter the address of the deployment, save, then the key.

A commercial product needs a Vercel plan that allows commercial use (the Hobby plan does not).

## Environment

See `.env.example`. With `SHARE_STORE=memory` nothing else is needed: one organization exists, with the key in `SHARE_DEV_KEY`.
