import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // No test may reach a real model: the agent service refuses every real engine (DEVELOPMENT.md).
    env: { ACADUS_FORBID_REAL_ENGINES: '1' },
    // Every package with a vitest.config.mjs is a project, so a new package under packages/ is tested without editing this file.
    projects: ['packages/*/vitest.config.mjs'],
  },
});
