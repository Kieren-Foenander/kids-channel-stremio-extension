# Working on Kids Channels

A Stremio add-on that gives a family TV and Movie Channels, with a Parent Page to set them up. `CONTEXT.md` defines the words used here and in the code; `PRODUCT.md` and `DESIGN.md` say who it is for and how it looks; `docs/adr/` has the decisions. The app is live and public, and so is this repository: never put a Household's secret, a token or anything about a family in code, tests, issues or pull requests.

## Installed add-ons cannot be updated

A family installs the add-on once, and Stremio keeps its address and its Channel ids. So these may be added to but never changed: the routes in `src/server/addon.ts`, the ids and catalogs in `src/domain/stremio.ts`, and the `/assets/` addresses in `src/server.ts`. `test/server/addon.test.ts` checks them.

## Where things go

- `src/domain/`: rules without a database or a network, such as how a schedule is filled, how a movie rotation is ordered and which torrent file is the right one. Also `calls.ts`, the inputs of every call the Parent Page makes.
- `src/server/`: Effect code. `calls.ts` answers the Parent Page, `addon.ts` answers Stremio, `upkeep.ts` and `preparation.ts` run from the cron triggers and the Workflow.
- `src/functions/api.ts`: the server functions the Parent Page calls. They check the session and run a call.
- `src/routes/`, `src/components/`, `src/lib/`: the Parent Page. It imports nothing but types from `src/server/`.

What the server needs from outside (the database, HTTP, the clock, the Workflow) comes from the services in `src/server/services.ts`, so tests run the real code with only those replaced.

## Changing a Channel

Several requests can change a Channel at the same moment: Stremio asks for the same episode more than once, and a Parent edits while someone watches. A change is read, decided and saved with the `revision` it was read at. If another change got in first, nothing is saved and it is decided again (`src/server/tv.ts`, `src/server/movies.ts`). Don't write to a Channel's tables any other way.

## Queries

Every query is a `.sql` file in `src/server/sql/`, imported from `src/server/` only and run with `effect(query, params)` from `reylo/effect`. [Reylo](https://reylo.dev/docs/sqlite) works out its types from `migrations/` (`bun run db:types` builds the file it reads), so don't write row types by hand or cast a result to fit.

- One statement per file. Name columns as the code reads them: `video_id as "videoId"`.
- Pass a list as one JSON value (`json_each`, or `::rows(...)` for rows). D1 takes at most 100 bound values.
- Statements that must all happen or none go through `atomically` (`src/server/atomically.ts`). D1 has no other transactions.
- A text column with a fixed set of values is only `string` to Reylo. A `case` in the query gives its values as a type.
- D1 bills by rows read and written, and the free plan allows 5 million and 100,000 a day. Check that a query that runs often uses an index, and write only what changed.

## Verify every change

`bun run check` runs lint, typecheck and tests. The same runs before every push (`.githooks/pre-push`, turned on by `bun install`) and in CI. Fix what fails; don't skip it with `--no-verify`.

- **A server change** gets a test in `test/server/`, which runs the real code on SQLite with every migration. `outside.ts` stands in for Cinemeta, TorBox and the torrent indexes. Test what Stremio or the Parent gets and what is stored, not only that it answers.
- **A rule in `src/domain/`** gets a unit test in `test/`.
- **A migration** is a new file with the next number. Never edit, rename or delete one that is on `master`; CI fails if you do, because deployed databases have already run it.
- **A page that is new or changed** gets a browser test in `e2e/web/` for what someone does on it (`bun run e2e`). Tag it `smoke` if it needs nothing from Cinemeta or TorBox: those also run against a pull request's preview.

## Test ids

Tests find elements by test id and by nothing else, because wording, roles and layout change. `test/test-ids.test.ts` fails the build if these rules are broken.

- Every id is in `src/domain/test-ids.ts`. Never write one as a string in a page or a test.
- The format is `<screen>.<element>`, in lower-case words joined by hyphens. One of many adds `:<key>`, a key from the data and never a position on screen.
- What an element shows goes in `data-state`, and a value in `data-value`. Tests check those, never the words on screen.

## Keep tooling up to date, in its own pull request

Dependabot opens grouped update pull requests every Monday. Don't mix version bumps into other work. Keep prereleases (tsrs, Alchemy betas) and Effect's packages on exact, matching versions. The `playwright-core` that `@e2e-dev/web` pins and the Playwright image in `.github/workflows/ci.yml` move together; `test/playwright-image.test.ts` fails until they match.
