import { defineProject } from 'vitest/config';

// Pure tests of the extension's package files. Nothing here imports vscode; the integration tests
// that need the editor live in test/suite and run through `npm run test:integration`.
export default defineProject({
  test: {
    name: 'extension',
    include: ['test/unit/**/*.test.ts'],
  },
});
