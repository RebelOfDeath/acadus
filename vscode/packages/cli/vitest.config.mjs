import { defineProject } from 'vitest/config';
import { buildCardAssets } from './scripts/build-cards.mjs';

const cards = buildCardAssets();

export default defineProject({
  // The MCP Apps cards, bundled as the CLI build bundles them (scripts/build-cards.mjs).
  define: {
    __ACADUS_CARD_SCRIPT__: JSON.stringify(cards.script),
    __ACADUS_CARD_CSS__: JSON.stringify(cards.css),
  },
  test: {
    // No test may reach a real model: the agent service refuses every real engine.
    env: { ACADUS_FORBID_REAL_ENGINES: '1' },
    name: 'cli',
    testTimeout: 60_000,
    hookTimeout: 60_000,
    include: ['test/**/*.test.ts'],
    exclude: ['**/node_modules/**'],
  },
});
