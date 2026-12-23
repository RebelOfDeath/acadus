import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Tests of the diagram engine load it from its source, which names its vendored packages so.
const vendor = path.resolve(import.meta.dirname, 'packages', 'tikz-engine', 'vendor');

// Opt-in tests that need real external tools (acadus-exp, acadus-kb, latexmk, a real agent).
// They are named *.integration.test.ts, are not part of `npm test`, and skip when a tool is missing.
export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@tikz-editor\/(core|lezer-tex|lezer-tikz)$/,
        replacement: `${vendor}/$1/src/index.ts`,
      },
      {
        find: /^@tikz-editor\/(core|lezer-tex|lezer-tikz)\/(.*)$/,
        replacement: `${vendor}/$1/src/$2`,
      },
    ],
  },
  test: {
    // No test may reach a real model: the agent service refuses every real engine (DEVELOPMENT.md).
    env: { ACADUS_FORBID_REAL_ENGINES: '1' },
    include: ['packages/*/test/**/*.integration.test.ts'],
    passWithNoTests: true,
    testTimeout: 120_000,
  },
});
