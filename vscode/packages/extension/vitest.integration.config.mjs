import path from 'node:path';
import { defineProject } from 'vitest/config';

// Opt-in tests that need real tools: TeX, the built pages in a headless Chromium, and the `claude` and `codex`
// programs (a health check with no model call). Each is skipped when its program is missing.
// Run in this folder: npx vitest run --config vitest.integration.config.mjs
export default defineProject({
  resolve: {
    alias: { vscode: path.resolve(import.meta.dirname, 'test/unit/vscodeStub.ts') },
  },
  test: {
    // No test may reach a real model: the agent service refuses every real engine (DEVELOPMENT.md).
    env: { ACADUS_FORBID_REAL_ENGINES: '1' },
    name: 'extension-integration',
    include: ['test/**/*.integration.test.ts'],
    testTimeout: 120_000,
  },
});
