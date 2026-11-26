import { defineConfig } from 'vitest/config';

// Opt-in tests that need real external tools (acadus-exp, acadus-kb, latexmk, a real agent).
// They are named *.integration.test.ts, are not part of `npm test`, and skip when a tool is missing.
export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.integration.test.ts'],
    passWithNoTests: true,
    testTimeout: 120_000,
  },
});
