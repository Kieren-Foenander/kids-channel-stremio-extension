import { QueryClientProvider } from "@tanstack/react-query"
import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router"
import { type ReactNode, useLayoutEffect, useState } from "react"
import { NarrowPage } from "~/components/page"
import { makeQueryClient } from "~/lib/query-client"
import { applyTheme, storedTheme } from "~/lib/theme"
import appCss from "~/styles.css?url"

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#fbfaf8" },
      { title: "Kids Channels" },
    ],
    links: [{ rel: "stylesheet", href: appCss }],
  }),
  shellComponent: RootDocument,
  component: Root,
  pendingComponent: () => <NarrowPage ident="Kids Channels" title="Loading Parent Page…" aria-busy />,
  notFoundComponent: PageNotFound,
})

function RootDocument({ children }: { readonly children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <a
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-[3px] focus:bg-foreground focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-background"
          href="#main"
        >
          Skip to content
        </a>
        {children}
        <Scripts />
      </body>
    </html>
  )
}

function Root() {
  const [queryClient] = useState(makeQueryClient)

  // Here rather than in ParentShell, so the pages without a Household have the Parent's theme too.
  useLayoutEffect(() => applyTheme(storedTheme()), [])

  return (
    <QueryClientProvider client={queryClient}>
      <Outlet />
    </QueryClientProvider>
  )
}

function PageNotFound() {
  return (
    <NarrowPage ident="Kids Channels" title="Page not found">
      <p className="mt-2 leading-relaxed text-muted-foreground">This Parent Page destination does not exist.</p>
      <Link className="mt-4 w-fit font-medium text-accent underline-offset-4 hover:underline" to="/">
        Create a Household
      </Link>
    </NarrowPage>
  )
}
