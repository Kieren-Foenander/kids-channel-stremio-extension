# Kids Channels

A Stremio add-on that brings back the TV channel. A Parent approves shows and movies and puts them on up to five TV Channels and five Movie Channels. A child picks a Channel and it plays: no browsing, and no list of sources.

- A **TV Channel** alternates between its shows at random and keeps each show's episodes in order. It goes on until someone stops it.
- A **Movie Channel** plays each of its movies once before any plays again, and stops after a short sign-off.
- The **Parent Page**, behind a six-digit PIN, is where Channels, programmes and the TorBox account are managed.

Programmes come from [Cinemeta](https://v3-cinemeta.strem.io), Stremio's own catalogue. They are played from the family's own [TorBox](https://torbox.app) account, straight from TorBox to the player. The next five programmes of each TV Channel are prepared ahead of time.

## Stack

- TanStack Start on Cloudflare Workers (`src/server.ts` is the Worker entry)
- Effect v4 for the server, with a Schema for every input
- D1 for data. [Reylo](https://reylo.dev) types the SQL: a `.sql` file is imported as a query, and its types come from the migrations
- A Cloudflare Workflow for preparing programmes
- Alchemy for infrastructure and deploys (`alchemy.run.ts`), GitHub Actions for CI and CD

```
src/domain/     rules without a database: schedules, rotations, choosing a source, call inputs
src/server/     Effect code: what Stremio gets (addon.ts), what the Parent Page gets (calls.ts)
src/server/sql/ every query, one per .sql file, typed by Reylo
src/functions/  server functions the Parent Page calls
src/routes/     the Parent Page
migrations/     D1 schema
tools/oxlint/   vendored anti-slop lint rules
```

[CONTEXT.md](CONTEXT.md) defines the words, [docs/adr](docs/adr) has the decisions, and [CLAUDE.md](CLAUDE.md) the rules for working on it.

## Run locally

You need [Bun](https://bun.sh) and Node 24 or later: Reylo and the schema script run on Node.

```sh
bun install
echo "CONFIG_SECRET=$(openssl rand -base64 32)" > .env
bun run dev
```

`bun run dev` is `alchemy dev`: it serves the app on http://localhost:1337 with a local database and applies the migrations.

| Command | What it does |
| --- | --- |
| `bun run check` | lint, typecheck and tests, as before every push and in CI |
| `bun run e2e` | the browser tests, against their own copy of the app with stand-ins for Cinemeta and TorBox |
| `bun run db:types` | rebuilds the schema file that types the queries, after pulling a migration with an editor open |

## Deploy

The Worker, the database, the Workflow and the cron triggers are declared in `alchemy.run.ts` and deployed with [Alchemy](https://alchemy.run). Each stage is a separate copy of all of them.

```sh
bunx alchemy profile edit --add Cloudflare   # once: sign in to Cloudflare
bun run deploy                               # your own stage
bun run deploy --stage prod                  # the live app
```

A push to `master` runs the checks and deploys `prod`. A pull request from a branch of this repository gets its own preview, removed when it closes. The workflows need two repository secrets:

- `CLOUDFLARE_API_TOKEN`, with these account permissions: Workers Scripts, D1 and Secrets Store (all Edit), and Account Settings (Read).
- `CLOUDFLARE_ACCOUNT_ID`.

`CONFIG_SECRET` signs Parent sessions and seals the stored TorBox tokens. The live Worker holds its own, set outside Alchemy, and a deploy leaves it alone. **Don't replace it**: with another, every family has to connect TorBox again. Cloudflare can't show it either.

## Security

- A Household's address holds a random 256-bit secret. Whoever has it can watch; changing anything needs the PIN.
- PINs are stored as salted PBKDF2-SHA-256 hashes. Five wrong tries from one network lock it out of that Household for 15 minutes, and thirty from anywhere lock everyone out. There is no way to recover a forgotten PIN.
- A Parent session lasts an hour, in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie. Changing the PIN ends the others.
- TorBox tokens are stored encrypted with AES-GCM and never leave the server.
- Deleting a Household deletes everything stored about it.

## After a change on the Parent Page

Stremio keeps what it has loaded in memory, whatever the add-on tells it. Close Stremio fully and open it again to see a change. What is already playing is not interrupted.
