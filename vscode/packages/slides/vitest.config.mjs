import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    env: { ACADUS_FORBID_REAL_ENGINES: '1' },
    name: 'slides',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/*.integration.test.ts'],
  },
});
