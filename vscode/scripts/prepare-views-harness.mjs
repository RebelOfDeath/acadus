#!/usr/bin/env node
// Prepares the views harness as an extension folder: packages/extension/out/views-harness/.
//
// The harness (packages/extension/test/views-harness) runs the sidebar views over fake services. It is built with
// the integration tests (`npm run build -w packages/extension`, which writes out/test/views-harness/extension.js).
// This script gives it a package.json with the contributions of the real extension (views, commands, menus), so the
// editor shows the same views, and links the real webview bundles and resources. The integration tests and
// `scripts/screenshot-views.mjs --mode demo` start VS Code on the result.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function prepareViewsHarness(
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
) {
  const extensionDir = path.join(root, 'packages', 'extension');
  const built = path.join(extensionDir, 'out', 'test', 'views-harness', 'extension.js');
  if (!existsSync(built)) throw new Error(`${built} is missing. Run: npm run build`);
  const media = path.join(extensionDir, 'media');
  if (!existsSync(path.join(media, 'webview')))
    throw new Error('The webview bundles are missing. Run: npm run build');
  const real = JSON.parse(readFileSync(path.join(extensionDir, 'package.json'), 'utf8'));
  const dir = path.join(extensionDir, 'out', 'views-harness');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify(
      {
        name: 'acadus-views-harness',
        displayName: 'Acadus views harness',
        version: real.version,
        publisher: 'acadus-test',
        engines: real.engines,
        main: './extension.js',
        activationEvents: ['onStartupFinished'],
        contributes: real.contributes,
      },
      null,
      2,
    ),
  );
  copyFileSync(built, path.join(dir, 'extension.js'));
  symlinkSync(media, path.join(dir, 'media'), 'dir');
  symlinkSync(path.join(root, 'packages', 'core', 'resources'), path.join(dir, 'resources'), 'dir');
  return dir;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(prepareViewsHarness());
