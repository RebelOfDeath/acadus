import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // No test may reach a real model: the agent service refuses every real engine (docs/agent-brief.md).
    env: { ACADUS_FORBID_REAL_ENGINES: '1' },
    projects: ['packages/core', 'packages/cli', 'packages/extension', 'packages/webview-ui'],
  },
});
