import tailwindcss from "@tailwindcss/vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import reylo from "reylo/vite"
import { defineConfig } from "vite"

// Alchemy adds the Cloudflare plugin itself when it builds or serves the app (see alchemy.run.ts).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  // The Content-Security-Policy refuses a font written into the stylesheet, which Vite does with a small one.
  build: { assetsInlineLimit: 0 },
  environments: { ssr: { build: { rolldownOptions: { external: ["cloudflare:workers"] } } } },
  plugins: [reylo(), tailwindcss(), tanstackStart(), viteReact()],
})
