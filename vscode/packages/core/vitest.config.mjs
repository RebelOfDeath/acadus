import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'core',
    include: ['test/**/*.test.ts'],
    // Opt-in tests that need real tools never run by default. `*.agent-integration.test.ts` call a real
    // agent engine (a model); see vitest.agent-integration.config.mjs.
    exclude: ['**/node_modules/**', '**/*.integration.test.ts', '**/*.agent-integration.test.ts'],
  },
});
