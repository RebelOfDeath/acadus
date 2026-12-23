import path from 'node:path';
import { defineProject } from 'vitest/config';

// The diagram editor's tests run the TikZ engine from source, which imports its vendored packages by these names.
const vendor = path.resolve(import.meta.dirname, '..', 'tikz-engine', 'vendor');

export default defineProject({
  // Preact's automatic JSX runtime for the .tsx components and their tests.
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  resolve: {
    alias: [
      {
        find: /^@tikz-editor\/(core|lezer-tex|lezer-tikz)$/,
        replacement: `${vendor}/$1/src/index.ts`,
      },
      { find: /^@tikz-editor\/(core|lezer-tex|lezer-tikz)\//, replacement: `${vendor}/$1/src/` },
    ],
  },
  test: {
    // No test may reach a real model: the agent service refuses every real engine (DEVELOPMENT.md).
    env: { ACADUS_FORBID_REAL_ENGINES: '1' },
    name: 'webview-ui',
    environment: 'happy-dom',
    include: ['test/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/*.integration.test.ts'],
    css: false,
    setupFiles: ['test/setup.ts'],
  },
});
