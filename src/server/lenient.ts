import { Effect, Schema } from "effect"

/**
 * For reading what other services send. They leave fields out, or fill them with something other
 * than they document, and one odd field should not cost the whole answer.
 */

export const Text = Schema.Trim.check(Schema.isNonEmpty())

export const Amount = Schema.Union([Schema.Finite, Schema.FiniteFromString])

/** Null when it is missing or something else. */
export const orNull = <S extends Schema.Constraint>(schema: S) =>
  Schema.NullOr(schema).pipe(
    Schema.catchDecoding(() => Effect.succeedSome(null)),
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  )

/** A list with null for each item that cannot be read. */
export const listOf = <S extends Schema.Constraint>(item: S) =>
  Schema.Array(Schema.NullOr(item).pipe(Schema.catchDecoding(() => Effect.succeedSome(null))))

export const present = <A>(items: ReadonlyArray<A | null> | null): ReadonlyArray<A> => items?.flatMap((item) => (item === null ? [] : [item])) ?? []
