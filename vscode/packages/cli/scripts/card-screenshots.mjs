#!/usr/bin/env node
/* global window */
// Screenshots of the MCP Apps cards of `acadus mcp`, in light and dark, in headless Chromium.
//
//   npm run build -w packages/cli
//   node packages/cli/scripts/card-screenshots.mjs [--out ../notes/mcp-apps]
//
// Reads each card from the built server (dist/acadus.cjs mcp, over stdio) and loads it in a fake host
// (test/cards/host.ts) that speaks the MCP Apps bridge through the SDK's AppBridge, sends the tool input and
// result, and answers the card's tool calls with canned results. Fails on a console error, a CSP violation
// or a missing call. Headless only: it opens no window.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { buildSync } from 'esbuild';
import { chromium } from 'playwright-core';

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const outIndex = argv.indexOf('--out');
const outDir = path.resolve(
  packageDir,
  outIndex >= 0 ? argv[outIndex + 1] : '../../../notes/mcp-apps',
);
mkdirSync(outDir, { recursive: true });

async function readCards() {
  const project = mkdtempSync(path.join(tmpdir(), 'acadus-cards-'));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(packageDir, 'dist', 'acadus.cjs'), 'mcp', '--project', project],
    env: { PATH: process.env.PATH ?? '', HOME: project },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'card-screenshots', version: '1' });
  try {
    await client.connect(transport);
    const read = async (uri) => (await client.readResource({ uri })).contents[0].text;
    return {
      status: await read('ui://acadus/status-card.html'),
      rewrites: await read('ui://acadus/rewrite-card.html'),
    };
  } finally {
    await client.close();
    rmSync(project, { recursive: true, force: true });
  }
}

function hostScript() {
  const result = buildSync({
    entryPoints: [path.join(packageDir, 'test', 'cards', 'host.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    logLevel: 'silent',
  });
  return result.outputFiles[0].text;
}

const HOST_PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  html { background: #ffffff; } html[data-theme='dark'] { background: #262624; }
  body { margin: 0; padding: 20px; font-family: system-ui, sans-serif; }
  #slot { width: 560px; }
  iframe { display: block; width: 100%; height: 120px; border: 1px solid #d8d6cf; border-radius: 10px; }
  html[data-theme='dark'] iframe { border-color: #3c3b37; }
</style></head><body><div id="slot"></div></body></html>`;

// Canned tool results, in the shapes of packages/core/src/ops.
const project = '/home/ada/papers/iris-classification';
const staleStatus = {
  acadusEnabled: true,
  projectDir: project,
  producerCount: 3,
  artifactCount: 7,
  staleArtifacts: [
    { artifactId: 'test_accuracy', producerId: 'train', reason: 'input_changed' },
    { artifactId: 'macro_f1', producerId: 'train', reason: 'input_changed' },
    { artifactId: 'confusion_matrix', producerId: 'plot', reason: 'output_missing' },
  ],
  problems: [],
  pdfCurrent: false,
  pendingRewrites: 0,
};
const currentStatus = {
  ...staleStatus,
  staleArtifacts: [],
  pdfCurrent: true,
};
const rewrites = [
  {
    rewriteId: 'rw1',
    artifactId: 'test_accuracy',
    file: 'paper/results.tex',
    line: 12,
    original:
      'On the held-out split the classifier reaches 94.67% accuracy, up from 91.33% for the baseline.',
    proposed:
      'On the held-out split the classifier reaches 96.00% accuracy, up from 91.33% for the baseline.',
  },
  {
    rewriteId: 'rw2',
    artifactId: 'macro_f1',
    file: 'paper/abstract.tex',
    line: 3,
    original: 'It reaches a macro F1 of 0.94 with 150 samples.',
    proposed: 'It reaches a macro F1 of 0.96 with 150 samples.',
  },
];
const regeneration = {
  runs: [
    {
      producerId: 'train',
      succeeded: true,
      notRunReason: null,
      changedArtifacts: ['test_accuracy', 'macro_f1'],
    },
    {
      producerId: 'plot',
      succeeded: true,
      notRunReason: null,
      changedArtifacts: ['confusion_matrix'],
    },
  ],
  proposedRewrites: rewrites,
  remainingStale: [],
  valueChanges: [{ artifactId: 'test_accuracy' }, { artifactId: 'macro_f1' }],
};
const explanation = {
  producerId: 'train',
  inputs: [
    { path: 'data/iris.csv', currentHash: 'a1' },
    { path: 'scripts/train.py', currentHash: 'b2' },
  ],
  inputsHashMatches: false,
  artifacts: staleStatus.staleArtifacts.slice(0, 2),
  lastProduced: { commit: '4f2a9c1e88', at: '2026-12-18T14:02:11Z', dirtyWorkingTree: false },
};

const SCENARIOS = [
  {
    name: 'status-stale',
    card: 'status',
    toolResult: staleStatus,
    responses: { acadus_explain_freshness: [explanation] },
    async act(frame, page) {
      await frame.getByRole('button', { name: 'Explain why train is stale' }).click();
      await frame.getByText('Its inputs changed since the last run.').waitFor();
      // Back to the Regenerate button of train with the keyboard, to show the focus ring.
      await page.keyboard.press('Shift+Tab');
    },
    expectCalls: ['acadus_explain_freshness'],
  },
  {
    name: 'status-current',
    card: 'status',
    toolResult: currentStatus,
    responses: {},
    expectCalls: [],
  },
  {
    name: 'status-after-regenerate',
    card: 'status',
    toolResult: staleStatus,
    responses: {
      acadus_regenerate_all_stale: [regeneration],
      acadus_status: [{ ...currentStatus, pendingRewrites: 2 }],
      acadus_list_pending_rewrites: [{ rewrites }],
    },
    async act(frame) {
      await frame.getByRole('button', { name: 'Regenerate stale' }).click();
      await frame.getByText('2 rewrites proposed.').waitFor();
    },
    expectCalls: ['acadus_regenerate_all_stale', 'acadus_status', 'acadus_list_pending_rewrites'],
  },
  {
    name: 'rewrite-pending',
    card: 'rewrites',
    toolResult: { rewrites },
    responses: {},
    expectCalls: [],
  },
  {
    name: 'rewrite-after-approve',
    card: 'rewrites',
    toolResult: { rewrites },
    responses: {
      acadus_apply_rewrite: [{ rewriteId: 'rw1', applied: true, reason: null }],
      acadus_list_pending_rewrites: [{ rewrites: rewrites.slice(1) }],
    },
    async act(frame) {
      await frame.getByRole('button', { name: 'Approve' }).first().press('Enter');
      await frame.getByText('Applied the rewrite in paper/results.tex:12.').waitFor();
    },
    expectCalls: ['acadus_apply_rewrite', 'acadus_list_pending_rewrites'],
    async check(page, frame) {
      const focused = await frame.locator(':focus').getAttribute('data-key');
      if (focused !== 'approve-rw2') throw new Error(`Focus after approve is on ${focused}`);
      const context = await page.evaluate(() => window.modelContext.length);
      if (context !== 1) throw new Error('The card did not update the model context.');
    },
  },
];

const cards = await readCards();
const host = hostScript();
const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  for (const scenario of SCENARIOS) {
    for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({
        viewport: { width: 600, height: 900 },
        deviceScaleFactor: 2,
        colorScheme: theme,
      });
      const problems = [];
      page.on('console', (message) => {
        if (message.type() === 'error' || /Content.Security.Policy/i.test(message.text())) {
          problems.push(message.text());
        }
      });
      page.on('pageerror', (error) => problems.push(String(error)));
      await page.setContent(HOST_PAGE);
      await page.evaluate(
        (s) => {
          window.scenario = s;
        },
        {
          html: cards[scenario.card],
          theme,
          toolInput: { projectPath: project },
          toolResult: scenario.toolResult,
          responses: scenario.responses,
        },
      );
      await page.addScriptTag({ content: host });
      await page.evaluate(() => window.hostReady);
      const frame = page.frameLocator('iframe');
      await frame.locator('h1').waitFor();
      if (scenario.act) await scenario.act(frame, page);
      await page.waitForTimeout(150);
      const calls = await page.evaluate(() => window.calls);
      const names = calls.map((c) => c.name);
      for (const name of scenario.expectCalls) {
        if (!names.includes(name)) problems.push(`no call to ${name}`);
      }
      for (const call of calls) {
        if (call.arguments?.projectPath !== project) {
          problems.push(`${call.name} without the projectPath of the tool input`);
        }
      }
      if (scenario.check) await scenario.check(page, frame).catch((e) => problems.push(String(e)));
      const file = path.join(outDir, `${scenario.name}-${theme}.png`);
      await page.locator('#slot').screenshot({ path: file });
      console.log(
        `${problems.length === 0 ? 'ok  ' : 'FAIL'} ${path.relative(process.cwd(), file)}`,
      );
      if (problems.length > 0) failures.push(`${scenario.name} ${theme}: ${problems.join('; ')}`);
      await page.close();
    }
  }
} finally {
  await browser.close();
}
if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
