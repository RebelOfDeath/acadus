import path from 'node:path';
import { defineProject } from 'vitest/config';

// Opt-in tests that need real tools (the `claude` and `codex` programs, as a health check with no model call).
// Run with: npx vitest run --config packages/extension/vitest.integration.config.mjs
export default defineProject({
  resolve: {
    alias: { vscode: path.resolve(import.meta.dirname, 'test/unit/vscodeStub.ts') },
  },
  test: {
    name: 'extension-integration',
    include: ['test/unit/**/*.integration.test.ts'],
    testTimeout: 120_000,
  },
});
