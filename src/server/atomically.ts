import { D1Client } from "@effect/sql-d1"
import { Effect, Option } from "effect"
import { SqlClient, SqlError } from "effect/sql"
import { batch, type BoundQuery, type Cardinality } from "reylo"
import { effect } from "reylo/effect"

/** A query from src/server/sql with its parameters, as `query.bindParams()` makes it. */
// oxlint-disable-next-line typescript/no-explicit-any -- any row and any parameters, as Reylo's own batch() takes them
export type Bound = Pick<BoundQuery<any, any, Cardinality, "sqlite">, "query" | "params">

type Results<T extends ReadonlyArray<Bound>> = Awaited<ReturnType<typeof batch<T>>>

/**
 * Runs queries as one: all of them or none, with nothing else in between. D1 cannot hold a
 * transaction open, but runs a batch atomically; the tests' SQLite runs them in a transaction.
 * Answers each query's result, in order.
 */
export const atomically = <const T extends ReadonlyArray<Bound>>(
  queries: T,
): Effect.Effect<Results<T>, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const d1 = yield* Effect.serviceOption(D1Client.D1Client)

    if (Option.isSome(d1)) {
      return yield* Effect.tryPromise({
        // SAFETY: batch() keeps each query's result type; naming the queries' own type only stops it checking the dialect again.
        try: () => batch(d1.value.config.db, queries as ReadonlyArray<Bound>) as Promise<Results<T>>,
        catch: (cause) =>
          new SqlError.SqlError({ reason: new SqlError.UnknownError({ cause, message: "Failed to run a batch", operation: "batch" }) }),
      })
    }

    const sql = yield* SqlClient.SqlClient
    const results: unknown = yield* sql.withTransaction(Effect.forEach(queries, ({ query, params }) => effect(query, params)))

    // SAFETY: each query answers what batch() types it as, in the same order; forEach only loses which is which.
    return results as Results<T>
  })

/**
 * Whether a query was refused by the constraint named like this ("approved_programmes", say).
 * D1 reports a broken constraint only in its message, so that is what is read.
 */
export const isRefusedBy = (constraint: string) => (error: { readonly _tag: string }): boolean => {
  if (!(error instanceof SqlError.SqlError)) return false

  const messages: Array<string> = []

  for (let cause: unknown = error.reason; cause instanceof Error; cause = cause.cause) messages.push(cause.message)

  return messages.some((message) => /constraint|limit reached/i.test(message) && message.includes(constraint))
}
