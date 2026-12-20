import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    // No test may reach a real model: the agent service refuses every real engine.
    env: { ACADUS_FORBID_REAL_ENGINES: '1' },
    name: 'cli',
    testTimeout: 60_000,
    hookTimeout: 60_000,
    include: ['test/**/*.test.ts'],
    exclude: ['**/node_modules/**'],
  },
});
