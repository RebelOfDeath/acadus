// Bundles the MCP Apps cards (src/mcp/apps/view) into one script and one stylesheet, as strings. The CLI
// build (esbuild.mjs) and the tests (vitest.config.mjs) define them as __ACADUS_CARD_SCRIPT__ and
// __ACADUS_CARD_CSS__, and src/mcp/apps/resources.ts writes them into each card's HTML. The cards run in
// the host's sandboxed iframe, so the bundle has no imports and loads nothing.
import { buildSync } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const viewDir = path.join(packageDir, 'src', 'mcp', 'apps', 'view');

/** @returns {{ script: string, css: string }} */
export function buildCardAssets() {
  const script = buildSync({
    entryPoints: [path.join(viewDir, 'main.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['chrome111', 'safari16.4', 'firefox115'],
    minify: true,
    legalComments: 'none',
    logLevel: 'silent',
  });
  const css = buildSync({
    entryPoints: [path.join(viewDir, 'card.css')],
    bundle: true,
    write: false,
    minify: true,
    logLevel: 'silent',
  });
  return { script: text(script), css: text(css) };
}

function text(result) {
  const file = result.outputFiles?.[0];
  if (file === undefined) throw new Error('The card bundle produced no output.');
  return file.text;
}
