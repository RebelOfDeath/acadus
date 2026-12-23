import path from 'node:path';
import { defineConfig } from 'vitest/config';

const vendor = (name) => path.resolve(import.meta.dirname, 'vendor', name, 'src');

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@tikz-editor\/(core|lezer-tex|lezer-tikz)$/,
        replacement: `${path.resolve(import.meta.dirname, 'vendor')}/$1/src/index.ts`,
      },
      { find: '@tikz-editor/core', replacement: vendor('core') },
      { find: '@tikz-editor/lezer-tex', replacement: vendor('lezer-tex') },
      { find: '@tikz-editor/lezer-tikz', replacement: vendor('lezer-tikz') },
    ],
  },
  test: {
    name: 'tikz-engine',
    // No test may reach a real model (DEVELOPMENT.md).
    env: { ACADUS_FORBID_REAL_ENGINES: '1' },
    include: ['test/**/*.test.ts'],
  },
});
