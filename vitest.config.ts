import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./vitest.setup.ts"],
    testTimeout: 60_000,
    coverage: {
      provider: "v8",
      include: ["src/sim/**/*.ts", "src/lib/**/*.ts", "src/hooks/**/*.ts", "src/sw/**/*.ts"],
      // Las entradas del service worker y de los Web Workers solo corren en un navegador (las pruebas
      // e2e/offline.spec.ts, e2e/escenarios.spec.ts y e2e/paginas.spec.ts).
      exclude: ["**/*.test.ts", "src/sw/worker.ts", "src/lib/*.worker.ts"],
      reporter: ["text-summary", "json-summary", "lcov", "html"],
    },
  },
});
