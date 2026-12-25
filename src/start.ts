import { createCsrfMiddleware, createStart } from "@tanstack/react-start"

export const startInstance = createStart(() => ({
  // The Parent Page is drawn in the browser. The server sends the page around it, which holds nothing of the Household.
  defaultSsr: false,
  requestMiddleware: [createCsrfMiddleware({ filter: ({ handlerType }) => handlerType === "serverFn" })],
}))

declare module "@tanstack/react-start" {
  interface Register {
    server: { requestContext: { readonly nonce: string } }
  }
}
