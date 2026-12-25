import startHandler from "@tanstack/react-start/server-entry"
import { Effect } from "effect"
import { testIds } from "~/domain/test-ids"
import appCss from "~/styles.css?url"
import { randomToken } from "./crypto"
import * as Households from "./households"

/** The Parent Page's documents, and what every response of it is sent with. */

const policy = (scripts: string) =>
  `default-src 'none'; connect-src 'self'; img-src 'self' https: data:; font-src 'self'; style-src 'self'; script-src ${scripts}; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`

const HEADERS = {
  "x-content-type-options": "nosniff",
  // The address of the page holds the Household's secret, so no other site is told it.
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "cache-control": "no-store",
}

const withHeaders = (response: Response, headers: Readonly<Record<string, string>>) => {
  const all = new Headers(response.headers)

  for (const [name, value] of Object.entries(headers)) all.set(name, value)

  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: all })
}

const NOT_FOUND = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#fbfaf8">
  <title>Household not found — Kids Channels</title>
  <link rel="stylesheet" href="${appCss}">
</head>
<body>
  <main id="main" data-testid="${testIds.notFound.household}" class="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-16">
    <h1 class="text-[clamp(1.75rem,6vw,2.5rem)] leading-[1.08] font-semibold tracking-[-0.02em] text-balance">Household not found</h1>
    <p class="mt-2 leading-relaxed text-muted-foreground">This private Household URL is unavailable. Check the complete URL, or create a new Household.</p>
    <a class="mt-4 w-fit font-medium text-accent underline-offset-4 hover:underline" href="/">Create a new Household</a>
  </main>
</body>
</html>`

const notFound = () =>
  new Response(NOT_FOUND, {
    status: 404,
    headers: { ...HEADERS, "content-type": "text/html; charset=utf-8", "content-security-policy": policy("'none'") },
  })

export const handle = (request: Request) =>
  Effect.gen(function* () {
    const [, secret] = /^\/households\/([^/]+)/.exec(new URL(request.url).pathname) ?? []
    const isKnown = secret === undefined || (yield* Effect.isSuccess(Effect.catchTag(Households.find(secret), "SqlError", Effect.die)))

    if (!isKnown) return notFound()

    // Start writes a small script into the document. The nonce lets that one run and no other.
    const nonce = yield* randomToken(16)
    const response = yield* Effect.promise(async () => startHandler.fetch(request, { context: { nonce } }))
    const isDocument = response.headers.get("content-type")?.startsWith("text/html")

    // Vite's development server puts styles and scripts of its own in the page.
    return withHeaders(
      response,
      isDocument && !import.meta.env.DEV ? { ...HEADERS, "content-security-policy": policy(`'self' 'nonce-${nonce}'`) } : HEADERS,
    )
  })
