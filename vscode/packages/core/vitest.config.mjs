import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    // No test may reach a real model: the agent service refuses every real engine (docs/agent-brief.md).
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
