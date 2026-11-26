import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'webview-ui',
    environment: 'happy-dom',
    include: ['test/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/*.integration.test.ts'],
  },
});
