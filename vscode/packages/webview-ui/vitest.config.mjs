import { defineProject } from 'vitest/config';

export default defineProject({
  // Preact's automatic JSX runtime for the .tsx components and their tests.
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  test: {
    // No test may reach a real model: the agent service refuses every real engine (docs/agent-brief.md).
    env: { ACADUS_FORBID_REAL_ENGINES: '1' },
    name: 'webview-ui',
    environment: 'happy-dom',
    include: ['test/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/*.integration.test.ts'],
    css: false,
    setupFiles: ['test/setup.ts'],
  },
});
