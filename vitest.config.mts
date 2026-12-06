import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

// Alias `@/` مثل اپ؛ worktreeهای محلی Claude را از مجموعهٔ تست کنار بگذار
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/.next-check/**",
      "**/.claude/worktrees/**",
      "**/archive/**",
      // pstack skills ship their own Bun tests; they are not clinic tests.
      "**/.agents/skills/**",
    ],
  },
})
