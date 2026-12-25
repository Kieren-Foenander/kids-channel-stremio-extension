import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync, type SQLInputValue } from "node:sqlite"

/** Stands in for "cloudflare:workers" under the built Worker: bindings, with D1 on SQLite in memory. */

const database = new DatabaseSync(":memory:")

for (const file of readdirSync("migrations").toSorted()) {
  if (file.endsWith(".sql")) database.exec(readFileSync(join("migrations", file), "utf8"))
}

const statement = (sql: string, params: ReadonlyArray<SQLInputValue> = []) => {
  const all = async () => ({ success: true, results: database.prepare(sql).all(...params), meta: {} })

  return {
    bind: (...bound: ReadonlyArray<SQLInputValue>) => statement(sql, bound),
    all,
    run: all,
    first: async () => database.prepare(sql).get(...params) ?? null,
    raw: async () => {
      const prepared = database.prepare(sql)

      prepared.setReturnArrays(true)

      return prepared.all(...params)
    },
  }
}

const DB = {
  prepare: (sql: string) => statement(sql),
  batch: (statements: ReadonlyArray<ReturnType<typeof statement>>) => Promise.all(statements.map((each) => each.all())),
}

export const env = {
  DB,
  CONFIG_SECRET: "a secret for tests",
  STUB_ORIGIN: "",
  ATTEMPTS: { limit: async () => ({ success: true }) },
}

export const waitUntil = () => undefined

export class WorkflowEntrypoint {}
