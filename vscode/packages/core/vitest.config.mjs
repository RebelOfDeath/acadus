import path from 'node:path';
import { defineProject } from 'vitest/config';

// The tests of the acadus_tikz tools load the diagram engine from its source, which names its vendored packages so.
const vendor = path.resolve(import.meta.dirname, '..', 'tikz-engine', 'vendor');

export default defineProject({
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
    name: 'core',
    // Tests with real git, real processes or thousands of files are slow on a loaded machine.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    include: ['test/**/*.test.ts'],
    // Opt-in tests that need real tools never run by default. `*.agent-integration.test.ts` call a real
    // agent engine (a model); see vitest.agent-integration.config.mjs.
    exclude: ['**/node_modules/**', '**/*.integration.test.ts', '**/*.agent-integration.test.ts'],
  },
});
