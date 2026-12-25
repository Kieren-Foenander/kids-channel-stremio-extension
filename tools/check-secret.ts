/**
 * Fails unless CONFIG_SECRET opens a TorBox token the live app has stored. Prints no more than that.
 *
 *   CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… CONFIG_SECRET=… bun tools/check-secret.ts
 */
import { Config, Effect, Option, Redacted, Schema } from "effect"
import { unseal } from "../src/server/crypto"
import { ORIGINS, Settings } from "../src/server/services"

const DATABASE = "kids-channels"

const Databases = Schema.Struct({ result: Schema.Array(Schema.Struct({ uuid: Schema.String, name: Schema.String })) })

const Tokens = Schema.Struct({
  result: Schema.Array(
    Schema.Struct({ results: Schema.Array(Schema.Struct({ id: Schema.String, ciphertext: Schema.String, iv: Schema.String })) }),
  ),
})

const QUERY = `select id, torbox_token_ciphertext as ciphertext, torbox_token_iv as iv from households
  where torbox_token_ciphertext is not null and torbox_token_iv is not null
  order by torbox_token_updated_at desc limit 50`

const check = Effect.gen(function* () {
  const account = yield* Config.String("CLOUDFLARE_ACCOUNT_ID")
  const apiToken = yield* Config.Redacted("CLOUDFLARE_API_TOKEN")
  const secret = yield* Config.Redacted("CONFIG_SECRET")

  const ask = (path: string, init: RequestInit = {}) =>
    Effect.tryPromise(async () => {
      const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database${path}`, {
        ...init,
        headers: { authorization: `Bearer ${Redacted.value(apiToken)}`, "content-type": "application/json" },
      })

      if (!response.ok) throw new Error(`Cloudflare answered ${response.status}`)

      return response.json()
    })

  const { result: databases } = yield* Schema.decodeUnknownEffect(Databases)(yield* ask(`?name=${DATABASE}`))
  const database = databases.find(({ name }) => name === DATABASE)

  if (!database) return yield* Effect.die(`There is no database ${DATABASE}.`)

  const answer = yield* ask(`/${database.uuid}/query`, { method: "POST", body: JSON.stringify({ sql: QUERY }) })
  const tokens = (yield* Schema.decodeUnknownEffect(Tokens)(answer)).result.flatMap(({ results }) => results)

  const opened = yield* Effect.forEach(tokens, ({ id, ciphertext, iv }) => unseal(id, { ciphertext, iv })).pipe(
    Effect.provideService(Settings, { secret, origins: ORIGINS }),
  )

  if (tokens.length > 0 && !opened.some(Option.isSome)) {
    return yield* Effect.die("CONFIG_SECRET is not the one the live app uses. Nothing was deployed.")
  }

  yield* Effect.log(tokens.length > 0 ? "CONFIG_SECRET is the live one." : "No TorBox token is stored, so any CONFIG_SECRET will do.")
})

await Effect.runPromise(check)
