import { defineConfig } from 'vitest/config';

// Opt-in tests that call a real agent engine (`claude`, `codex`, an OpenAI-compatible endpoint). They use
// quota or money, so they are named *.agent-integration.test.ts, are excluded from every default run, and
// skip unless ACADUS_REAL_AGENT=1 is set. Run: ACADUS_REAL_AGENT=1 npm run test:agent-integration -w packages/core
export default defineConfig({
  test: {
    // No test may reach a real model: the agent service refuses every real engine (docs/agent-brief.md).
    env: { ACADUS_FORBID_REAL_ENGINES: '1' },
    name: 'core-agent-integration',
    include: ['test/**/*.agent-integration.test.ts'],
    passWithNoTests: true,
    testTimeout: 180_000,
  },
});
