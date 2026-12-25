import reylo from "reylo/vite"
import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [reylo()],
  test: { include: ["test/**/*.test.ts"] },
})
