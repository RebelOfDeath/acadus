import path from 'node:path';
import { configDefaults, defineProject } from 'vitest/config';
import { areasVitePlugin } from '../../scripts/areas-module.mjs';

// Pure tests of the extension's logic. The editor API is not available here: modules that import it
// resolve to a stub, which is enough to import them and read their exports. Code that calls the editor
// is covered by the integration tests in test/suite, run through `npm run test:integration`.
export default defineProject({
  plugins: [areasVitePlugin(path.resolve(import.meta.dirname, 'src/areas'))],
  resolve: {
    alias: { vscode: path.resolve(import.meta.dirname, 'test/unit/vscodeStub.ts') },
  },
  test: {
    // No test may reach a real model: the agent service refuses every real engine (docs/agent-brief.md).
    env: { ACADUS_FORBID_REAL_ENGINES: '1' },
    name: 'extension',
    include: ['test/unit/**/*.test.ts'],
    // Opt-in tests that call real tools: vitest.integration.config.mjs.
    exclude: [...configDefaults.exclude, '**/*.integration.test.ts'],
  },
});
