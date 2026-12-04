import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Components are rendered to markup in a few tests; they use the automatic JSX runtime, as Next does.
  esbuild: { jsx: "automatic" },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "@keeper": path.resolve(__dirname, "keeper"),
    },
  },
});
