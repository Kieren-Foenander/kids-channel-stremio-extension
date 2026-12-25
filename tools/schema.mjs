/**
 * Builds the empty SQLite file Reylo reads the schema from when it types the queries in src/server/sql/
 * (.reylo.yaml points at it). `migrations/` stays the only source: the file is never committed.
 *
 *   bun run db:types
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

const file = "reylo/schema.sqlite"
const draft = `${file}.${process.pid}`

mkdirSync("reylo", { recursive: true })

rmSync(draft, { force: true })

const database = new DatabaseSync(draft)

for (const name of readdirSync("migrations").filter((entry) => entry.endsWith(".sql")).toSorted()) {
  database.exec(readFileSync(join("migrations", name), "utf8"))
}

database.close()

// Swapped in whole, so an editor or another check running now never reads half a schema.
renameSync(draft, file)
