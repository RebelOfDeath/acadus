// Serves the built editor to a headless Chromium through request interception (no server, no window), with the
// fake host of host.ts. Used by e2e.mjs.
/* global window -- functions passed to the page run in the browser */
import { buildSync } from 'esbuild';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const built = path.resolve(here, '../../../../extension/media/webview/tikz');
const ORIGIN = 'http://tikz.test';

const THEMES = {
  light: {
    class: 'vscode-light',
    vars: {
      foreground: '#3b3b3b',
      'editor-background': '#ffffff',
      'sideBar-background': '#f8f8f8',
      'panel-border': '#e5e5e5',
      focusBorder: '#005fb8',
      descriptionForeground: '#6a6a6a',
      'toolbar-hoverBackground': 'rgba(184,184,184,0.31)',
      'icon-foreground': '#3b3b3b',
      'input-background': '#ffffff',
      'input-foreground': '#3b3b3b',
      'dropdown-background': '#ffffff',
      'dropdown-border': '#cecece',
      'dropdown-foreground': '#3b3b3b',
      'menu-background': '#ffffff',
      'menu-foreground': '#3b3b3b',
      'menu-selectionBackground': '#005fb8',
      'menu-selectionForeground': '#ffffff',
      'textLink-foreground': '#005fb8',
      'editorWidget-background': '#f8f8f8',
      'inputOption-activeBackground': '#bed6ed',
      'inputOption-activeForeground': '#000000',
      'inputOption-activeBorder': '#005fb8',
      'button-secondaryBackground': '#e5e5e5',
      'button-secondaryForeground': '#3b3b3b',
      'editorWarning-foreground': '#bf8803',
      errorForeground: '#f85149',
    },
  },
  dark: {
    class: 'vscode-dark',
    vars: {
      foreground: '#cccccc',
      'editor-background': '#1f1f1f',
      'sideBar-background': '#181818',
      'panel-border': '#2b2b2b',
      focusBorder: '#0078d4',
      descriptionForeground: '#9d9d9d',
      'toolbar-hoverBackground': 'rgba(90,93,94,0.31)',
      'icon-foreground': '#cccccc',
      'input-background': '#313131',
      'input-foreground': '#cccccc',
      'dropdown-background': '#313131',
      'dropdown-border': '#3c3c3c',
      'dropdown-foreground': '#cccccc',
      'menu-background': '#1f1f1f',
      'menu-foreground': '#cccccc',
      'menu-selectionBackground': '#0078d4',
      'menu-selectionForeground': '#ffffff',
      'textLink-foreground': '#4daafc',
      'editorWidget-background': '#202020',
      'inputOption-activeBackground': 'rgba(36,137,219,0.4)',
      'inputOption-activeForeground': '#ffffff',
      'inputOption-activeBorder': '#2488db',
      'button-secondaryBackground': '#313131',
      'button-secondaryForeground': '#cccccc',
      'editorWarning-foreground': '#cca700',
      errorForeground: '#f85149',
    },
  },
};

THEMES['high-contrast'] = {
  class: 'vscode-high-contrast',
  vars: {
    ...THEMES.dark.vars,
    foreground: '#ffffff',
    'editor-background': '#000000',
    'sideBar-background': '#000000',
    'panel-border': '#6fc3df',
    contrastBorder: '#6fc3df',
    contrastActiveBorder: '#f38518',
    focusBorder: '#f38518',
    descriptionForeground: '#ffffff',
    'icon-foreground': '#ffffff',
    'input-background': '#000000',
    'input-foreground': '#ffffff',
  },
};

const TYPES = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.ttf': 'font/ttf',
};

function html(theme) {
  const t = THEMES[theme];
  const vars = Object.entries(t.vars)
    .map(([k, v]) => `--vscode-${k}:${v};`)
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8">
<style>:root{${vars}--vscode-font-family:-apple-system,BlinkMacSystemFont,sans-serif;--vscode-font-size:13px;--vscode-editor-font-family:Menlo,monospace}
html,body{height:100%;margin:0}</style>
<link rel="stylesheet" href="/editor.css"></head>
<body class="${t.class}"><div id="root"></div>
<script src="/host.js"></script>
<script type="module" src="/editor.js"></script></body></html>`;
}

export async function openEditor({
  theme = 'light',
  width = 1280,
  height = 800,
  frames = false,
} = {}) {
  const host = buildSync({
    entryPoints: [path.join(here, 'host.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    logLevel: 'silent',
  }).outputFiles[0].text;
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error.stack ?? error)));
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text());
  });
  await page.addInitScript((record) => {
    window.__tikzDebug = true;
    if (record) window.__tikzFrameLog = [];
  }, frames);
  await page.route(`${ORIGIN}/**`, (route) => {
    const name = new URL(route.request().url()).pathname.slice(1);
    if (name === '' || name === 'index.html')
      return route.fulfill({ contentType: 'text/html', body: html(theme) });
    if (name === 'host.js') return route.fulfill({ contentType: 'text/javascript', body: host });
    try {
      const body = readFileSync(path.join(built, path.normalize(name)));
      return route.fulfill({
        contentType: TYPES[path.extname(name)] ?? 'application/octet-stream',
        body,
      });
    } catch {
      return route.fulfill({ status: 404, body: '' });
    }
  });
  await page.goto(`${ORIGIN}/index.html`);
  await page.waitForFunction(() => window.fakeHost.notices.some((n) => n.name === 'ready'));
  return { browser, page, errors };
}
