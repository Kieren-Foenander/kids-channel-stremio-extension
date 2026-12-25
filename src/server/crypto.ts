import { Clock, Effect, Option, Redacted, Result, Schema } from "effect"
import { Base64, Base64Url } from "effect/encoding"
import { Settings } from "./services"

/** PINs, Parent sessions and the sealed TorBox token. The formats are fixed by what is already stored. */

const encoder = new TextEncoder()

export const randomToken = (bytes: number): Effect.Effect<string> =>
  Effect.sync(() => Base64Url.encode(crypto.getRandomValues(new Uint8Array(bytes))))

const bytesOf = (decoded: Result.Result<Uint8Array, unknown>): Uint8Array<ArrayBuffer> =>
  // An empty value fails the check it is used in, as any other wrong value does.
  new Uint8Array(Result.getOrElse(decoded, () => new Uint8Array()))

const sha256 = (text: string) => Effect.promise(() => crypto.subtle.digest("SHA-256", encoder.encode(text)))

export const digest = (text: string): Effect.Effect<string> =>
  Effect.map(sha256(text), (hash) => Base64.encode(new Uint8Array(hash)))

// ---------------------------------------------------------------- PINs

const PIN_ITERATIONS = 100_000

const derivePin = (pin: string, salt: Uint8Array<ArrayBuffer>) =>
  Effect.promise(async () => {
    const key = await crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, ["deriveBits"])

    return new Uint8Array(
      await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PIN_ITERATIONS }, key, 256),
    )
  })

export interface StoredPin {
  readonly pinSalt: string
  readonly pinHash: string
}

export const hashPin = (pin: string): Effect.Effect<StoredPin> =>
  Effect.gen(function* () {
    const salt = crypto.getRandomValues(new Uint8Array(16))

    return { pinSalt: Base64.encode(salt), pinHash: Base64.encode(yield* derivePin(pin, salt)) }
  })

const equals = (left: Uint8Array, right: Uint8Array) => {
  let difference = left.length ^ right.length

  // Every byte is compared, so the time taken says nothing about where they differ.
  for (const [index, byte] of left.entries()) difference |= byte ^ (right[index] ?? 0)

  return difference === 0
}

export const isPin = (pin: string, stored: StoredPin): Effect.Effect<boolean> =>
  Effect.map(derivePin(pin, bytesOf(Base64.decode(stored.pinSalt))), (hash) =>
    equals(hash, bytesOf(Base64.decode(stored.pinHash))),
  )

// ---------------------------------------------------------------- Parent sessions

export const SESSION_SECONDS = 60 * 60

export interface SessionOwner {
  readonly id: string
  /** Goes up when the PIN changes, which ends the sessions made before. */
  readonly authVersion: number
}

const Session = Schema.fromJsonString(Schema.Struct({ expiresAt: Schema.Finite, authVersion: Schema.Finite }))

const sessionKey = Effect.gen(function* () {
  const { secret } = yield* Settings
  const material = yield* sha256(Redacted.value(secret))

  return yield* Effect.promise(() =>
    crypto.subtle.importKey("raw", material, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]),
  )
})

export const issueSession = (owner: SessionOwner): Effect.Effect<string, never, Settings> =>
  Effect.gen(function* () {
    const expiresAt = (yield* Clock.currentTimeMillis) + SESSION_SECONDS * 1000
    const payload = Base64Url.encode(JSON.stringify({ expiresAt, authVersion: owner.authVersion }))
    const key = yield* sessionKey
    const signature = yield* Effect.promise(() => crypto.subtle.sign("HMAC", key, encoder.encode(`${owner.id}.${payload}`)))

    return `${payload}.${Base64Url.encode(new Uint8Array(signature))}`
  })

/** When the session ends, or nothing if it is not a session of this Household. */
export const sessionEnd = (token: string, owner: SessionOwner): Effect.Effect<Option.Option<number>, never, Settings> =>
  Effect.gen(function* () {
    const [payload, signature, ...rest] = token.split(".")

    if (!payload || !signature || rest.length > 0) return Option.none()

    const key = yield* sessionKey
    const signed = encoder.encode(`${owner.id}.${payload}`)
    const isSigned = yield* Effect.promise(() => crypto.subtle.verify("HMAC", key, bytesOf(Base64Url.decode(signature)), signed))

    if (!isSigned) return Option.none()

    const now = yield* Clock.currentTimeMillis

    return Result.getSuccess(Base64Url.decodeString(payload)).pipe(
      Option.flatMap(Schema.decodeUnknownOption(Session)),
      Option.filter((session) => session.expiresAt > now && session.authVersion === owner.authVersion),
      Option.map((session) => session.expiresAt),
    )
  })

// ---------------------------------------------------------------- the TorBox token

export interface Sealed {
  readonly ciphertext: string
  readonly iv: string
}

const sealingKey = Effect.gen(function* () {
  const { secret } = yield* Settings
  const material = yield* sha256(`kids-channels:torbox-credential:${Redacted.value(secret)}`)

  return yield* Effect.promise(() => crypto.subtle.importKey("raw", material, "AES-GCM", false, ["encrypt", "decrypt"]))
})

// The Household's id is part of the seal, so one Household's token cannot be moved to another.
const sealing = (householdId: string, iv: Uint8Array<ArrayBuffer>) => ({
  name: "AES-GCM",
  iv,
  additionalData: encoder.encode(householdId),
  tagLength: 128,
})

export const seal = (householdId: string, text: string): Effect.Effect<Sealed, never, Settings> =>
  Effect.gen(function* () {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const key = yield* sealingKey
    const ciphertext = yield* Effect.promise(() => crypto.subtle.encrypt(sealing(householdId, iv), key, encoder.encode(text)))

    return { ciphertext: Base64.encode(new Uint8Array(ciphertext)), iv: Base64.encode(iv) }
  })

/** The sealed text, or nothing when it was sealed with another secret. */
export const unseal = (householdId: string, sealed: Sealed): Effect.Effect<Option.Option<Redacted.Redacted>, never, Settings> =>
  Effect.gen(function* () {
    const key = yield* sealingKey
    const iv = bytesOf(Base64.decode(sealed.iv))
    const ciphertext = bytesOf(Base64.decode(sealed.ciphertext))

    return yield* Effect.option(
      Effect.tryPromise(async () =>
        Redacted.make(new TextDecoder().decode(await crypto.subtle.decrypt(sealing(householdId, iv), key, ciphertext))),
      ),
    )
  })
