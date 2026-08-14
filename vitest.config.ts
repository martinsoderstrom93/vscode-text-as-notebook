import { defineConfig } from "vitest/config";

// The vitest unit suite covers only the vscode-free core and pure helpers under
// `tests/`. Integration tests live in `integration/` and `import "vscode"`,
// which only resolves inside a real extension host (@vscode/test-electron) — so
// scope vitest here to keep `npm test` from ever trying to load them headlessly.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
