import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const config = [
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "artifacts/**",
      "test-results/**",
      "playwright-report/**",
      "next-env.d.ts",
      // Copied verbatim from the Predict starter kit: not ours to restyle.
      "src/lib/pmamm-kit/**",
      // The yield backtest's reference waterfall, copied verbatim from the docs for T-GOLD: not ours to restyle.
      "tests/fixtures/yield/tranche_waterfall.cjs",
    ],
  },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      // `_`-prefixed names are deliberate placeholders.
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }],
    },
  },
];

export default config;
