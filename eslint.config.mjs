import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    // خروجی `npm run build:check` — همان `.next` است، فقط پوشهٔ جدا
    ".next-check/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".agents/skills/**",
    // Ponytail Cursor vendor (CommonJS pin) + project install wrapper
    "vendor/ponytail/**",
    "scripts/cursor-hooks.js",
  ]),
]);

export default eslintConfig;
