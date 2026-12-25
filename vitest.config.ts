import { fileURLToPath } from "node:url"
import reylo from "reylo/vite"
import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    // Only the built Worker asks for it (test/worker.test.ts).
    alias: { "cloudflare:workers": fileURLToPath(new URL("test/cloudflare-workers.ts", import.meta.url)) },
  },
  plugins: [reylo()],
  test: { include: ["test/**/*.test.ts"] },
})
