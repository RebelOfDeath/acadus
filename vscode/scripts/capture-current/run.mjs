#!/usr/bin/env node
/* global document, window, setTimeout */
// One consistent set of screenshots of every surface of the extension (../docs/images/vscode/current/).
//
//   npm run build
//   node scripts/capture-current/run.mjs [--themes light,dark,hc] [--sessions iris,pdf,kb,empty,demo] [--only a,b]
//                                        [--out ../docs/images/vscode/current] [--size 1440x900] [--keep]
//
// Every session starts VS Code with the real extension (and, for `demo`, the views harness) plus the dev extension
// `driver.ts`, which performs a scenario in the extension host. The window gets the same size in every session
// (CDP Browser.setWindowBounds), the screenshots are taken at CSS resolution, and the driver asks for a screenshot or
// a UI action (palette, click, view selection) by writing an event line and waiting for the ack file.
//
// Needs: the VS Code app (VSCODE_BIN), playwright-core, latexmk and synctex (pdf session), acadus-kb (kb session),
// and the iris example (ACADUS_HOME is the repository root, the folder that holds examples/).
import { execFile, spawn } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { prepareViewsHarness } from '../prepare-views-harness.mjs';

const exec = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const THEMES = {
  light: 'Default Light Modern',
  dark: 'Default Dark Modern',
  hc: 'Default High Contrast',
};
const themes = option('themes', 'light,dark,hc').split(',');
const sessions = option('sessions', 'iris,pdf,kb,empty,demo').split(',');
const only = option('only', '');
const outDir = path.resolve(root, option('out', '../docs/images/vscode/current'));
const [WIDTH, HEIGHT] = option('size', '1440x860').split('x').map(Number);
const bin = process.env.VSCODE_BIN ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findAcadus() {
  for (let dir = root; dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'examples', 'iris-classification'))) return dir;
  }
  throw new Error('examples/iris-classification was not found above ' + root);
}
const acadus = process.env.ACADUS_HOME ?? findAcadus();
const iris = path.join(acadus, 'examples', 'iris-classification');

mkdirSync(outDir, { recursive: true });
// Short paths: the IPC socket in the user data directory is limited to about 100 characters.
const scratch = mkdtempSync(path.join(tmpdir(), 'acu-'));

const FAKE_EDA = `import json, os
os.makedirs("results", exist_ok=True)
with open("results/eda_summary.json", "w") as f:
    json.dump({"n_samples": 150, "count_setosa": 50, "count_versicolor": 50, "count_virginica": 50,
               "petal_length_mean": 3.758, "petal_length_std": 1.765, "sepal_width_mean": 3.057,
               "sepal_width_std": 0.436, "petal_corr": 0.963}, f)
`;
const FAKE_TRAIN = `import json, os
os.makedirs("results", exist_ok=True)
with open("results/metrics.json", "w") as f:
    json.dump({"accuracy": 0.9333, "f1_macro": 0.9331, "precision_macro": 0.9402, "recall_macro": 0.9333,
               "best_hidden_size": 16, "best_learning_rate": 0.01, "best_alpha": 0.001, "n_train": 105,
               "n_test": 45, "n_features": 4, "n_classes": 3, "n_configs_searched": 27, "max_epochs": 200}, f)
`;

// ---------------------------------------------------------------------------------------------------------------
// Projects

function copyIris(dir, { standIns = true, runner = 'built-in' } = {}) {
  cpSync(iris, dir, { recursive: true, filter: (s) => !s.endsWith('.DS_Store') });
  if (standIns) {
    writeFileSync(path.join(dir, 'scripts', 'eda.py'), FAKE_EDA);
    writeFileSync(path.join(dir, 'scripts', 'train.py'), FAKE_TRAIN);
  }
  mkdirSync(path.join(dir, '.vscode'), { recursive: true });
  writeFileSync(
    path.join(dir, '.vscode', 'settings.json'),
    JSON.stringify({
      'acadus.runner.kind': runner,
      'acadus.latex.pdfSync': 'off',
      // Never show the library of the machine the screenshots are taken on.
      'acadus.zotero.localApiBaseUrl': 'http://127.0.0.1:9',
    }),
  );
}

async function kbCli(project, ...args) {
  const { stdout } = await exec(
    process.env.ACADUS_KB_BIN ?? 'acadus-kb',
    ['--kb', path.join(project, 'literature'), '-q', ...args],
    { env: { ...process.env, ACADUS_USER: 'tester@example.org' } },
  );
  return JSON.parse(stdout.trim().split('\n').filter(Boolean).at(-1) ?? '{}');
}
function idOf(answer) {
  const found = (value) => {
    if (value && typeof value === 'object') {
      for (const key of ['idea_id', 'id']) if (typeof value[key] === 'string') return value[key];
      for (const inner of Object.values(value)) {
        const result = found(inner);
        if (result) return result;
      }
    }
    return undefined;
  };
  return found(answer);
}

/** The iris example with an idea, a plan, an implementation record and an experiment (as test/screenshots/kb/run.mjs). */
async function prepareKb(project) {
  await kbCli(project, 'extensions', 'enable', 'ideation');
  const created = await kbCli(
    project,
    'ideation',
    'new',
    '--type',
    'hypothesis',
    '--title',
    'Search budget',
    '--statement',
    'A fixed search budget is better spent on many cheap trials than on a few full ones.',
    '--status',
    'active',
  );
  const idea = idOf(created);
  if (!idea) throw new Error('acadus-kb returned no idea id');
  await kbCli(
    project,
    'ideation',
    'edit',
    idea,
    '--statement',
    'A fixed search budget is better spent on many cheap, early-stopped trials than on a few full ones.',
  );
  await kbCli(
    project,
    'ideation',
    'ground',
    idea,
    'li2016hyperbandnovel-jvti7u',
    '--relation',
    'supports',
    '--evidence',
    'speeding up random search through adaptive resource allocation and early-stopping',
  );
  await kbCli(project, 'ideation', 'session', 'new', '--title', 'Is early stopping enough?');
  await kbCli(
    project,
    'ideation',
    'new',
    '--type',
    'question',
    '--title',
    'Does the budget depend on the model size?',
    '--statement',
    'Does the best split of the budget change with the size of the model?',
  );
  const plan = 'plan-search-budget-probe-m4n8r1';
  const record = 'impl-search-budget-probe-k3x9q2';
  const put = (relative, text) => {
    const file = path.join(project, ...relative.split('/'));
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  put(
    `.acadus/plans/${plan}.md`,
    `---
id: ${plan}
idea: ${idea}@2
status: draft
created_at: 2026-11-20T09:00:00Z
---

# Budget split probe

## Brief

Compare the accuracy of the model at a fixed budget when it is split into many early-stopped trials and into a few full ones.

## Approach

1. Add a producer \`budget_probe\` that runs both splits.
2. Declare that it tests the idea.

## Acceptance criteria

- The producer \`budget_probe\` declares \`tests: ${idea}@2\`.
- The smoke run finishes.

Smoke configuration:

\`\`\`yaml smoke
producer: budget_probe
\`\`\`

## Out of scope

- Changing the manuscript.
`,
  );
  put(
    `.acadus/implementations/${record}.json`,
    `${JSON.stringify(
      {
        format: 'acadus-implementation/1',
        id: record,
        plan,
        idea: { idea, version: 2, kb: null },
        agent: { job_id: 'job-1', engine: 'claude-cli', model: null },
        branch: `acadus/${plan}`,
        base_commit: '0123456789abcdef0123456789abcdef01234567',
        head_commit: '89abcdef0123456789abcdef0123456789abcdef',
        producers: ['budget_probe'],
        checks: [
          { check: 'manifest-valid', status: 'passed', message: null },
          { check: 'smoke-run', status: 'passed', message: 'budget_probe-1' },
        ],
        suggestions: [],
        state: 'done',
        created_at: '2026-11-20T10:00:00Z',
        ended_at: '2026-11-20T10:12:00Z',
      },
      null,
      2,
    )}\n`,
  );
  put(
    `.acadus/experiments/budget.yaml`,
    `id: budget\nproducer: budget_probe\ntests: {idea: ${idea}, version: 2}\nparams:\n  grid:\n    trials: [8, 64]\nseeds: {count: 2}\nbudget: {max_runs: 20}\n`,
  );
  return { idea, plan, record };
}

/** The iris paper compiled by the real latexmk, so the viewer has a PDF with SyncTeX data. */
async function compilePaper(project) {
  rmSync(path.join(project, 'paper', 'main.pdf'), { force: true });
  await exec(
    'latexmk',
    ['-pdf', '-synctex=1', '-interaction=nonstopmode', '-file-line-error', 'main.tex'],
    { cwd: path.join(project, 'paper') },
  ).catch((error) => console.warn('latexmk failed:', String(error).slice(0, 200)));
}

function onePagePdf(font, stream) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    font,
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  return `${out}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

/** A manuscript of about 2000 lines with several hundred bindings and figures, made from the body of the iris paper. */
function bigManuscript(project) {
  const file = path.join(project, 'paper', 'main.tex');
  const text = readFileSync(file, 'utf8');
  const begin = text.indexOf('\\section{Introduction}');
  const end = text.indexOf('\\bibliographystyle');
  const body = text.slice(begin, end);
  const bodyLines = body.split('\n').length;
  const copies = Math.ceil(1900 / bodyLines);
  let out = text.slice(0, begin);
  for (let i = 0; i < copies; i++)
    out += body.replaceAll('\\label{', `\\label{c${i}-`).replaceAll('\\ref{', `\\ref{c${i}-`);
  out += text.slice(end);
  writeFileSync(file, out);
  const lines = out.split('\n').length;
  const bindings = (out.match(/\\acadusvalue\{/g) ?? []).length;
  console.log(`big manuscript: ${lines} lines, ${bindings} bindings`);
}

async function prepare(session) {
  const dir = mkdtempSync(path.join(scratch, 'p-'));
  const project = path.join(
    dir,
    session === 'empty' || session === 'perf-empty' ? 'notes' : 'iris-classification',
  );
  let ids = {};
  if (session === 'empty' || session === 'perf-empty') {
    mkdirSync(path.join(project, 'scripts'), { recursive: true });
    writeFileSync(path.join(project, 'scripts', 'train.py'), FAKE_TRAIN);
    writeFileSync(path.join(project, 'README.md'), '# Notes\n');
    writeFileSync(
      path.join(project, 'paper.tex'),
      '\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n',
    );
  } else {
    copyIris(project, {
      standIns: session !== 'demo',
      runner: session === 'kb' || session === 'perf-memory' ? 'acadus-exp' : 'built-in',
    });
    if (session === 'perf-typing') bigManuscript(project);
    if (session === 'perf-typing' || session === 'perf-activate' || session === 'perf-memory')
      await compilePaper(project);
    if (session === 'kb' || session === 'perf-memory') ids = await prepareKb(project);
    if (session === 'pdf') {
      await compilePaper(project);
      writeFileSync(
        path.join(project, 'paper', 'needs-symbol.pdf'),
        onePagePdf(
          '<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>',
          'BT /F1 18 Tf 20 100 Td (abc) Tj ET',
        ),
      );
    }
    if (session === 'iris') {
      // The leftovers of the plugin's example runs, so the Runs view has rows.
      const leftovers = path.join(
        iris,
        '..',
        '..',
        'python',
        'examples',
        'iris-classification',
        '.acadus',
        'runs',
      );
      if (existsSync(leftovers))
        cpSync(leftovers, path.join(project, '.acadus', 'runs'), { recursive: true });
    }
  }
  return { dir, project, ids };
}

// ---------------------------------------------------------------------------------------------------------------
// The driver extension

const driverDir = path.join(scratch, 'driver');
mkdirSync(driverDir, { recursive: true });
writeFileSync(
  path.join(driverDir, 'package.json'),
  JSON.stringify({
    name: 'acadus-capture-driver',
    publisher: 'acadus',
    version: '0.0.0',
    engines: { vscode: '^1.101.0' },
    main: './driver.js',
    activationEvents: ['onStartupFinished'],
  }),
);
await build({
  entryPoints: [path.join(here, 'driver.ts')],
  outfile: path.join(driverDir, 'driver.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['vscode'],
  logLevel: 'error',
});

// ---------------------------------------------------------------------------------------------------------------
// Playwright side

async function freePort() {
  return await new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function widenSidebar(page, target = 430) {
  const box = await page.locator('.part.sidebar').boundingBox();
  if (!box || Math.abs(box.width - target) < 8) return;
  const x = box.x + box.width;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(box.x + target, y, { steps: 8 });
  await page.mouse.up();
  await page.mouse.move(WIDTH - 60, HEIGHT - 120);
  await sleep(400);
}

async function showOnly(page, name) {
  const headers = page.locator('.part.sidebar .pane-header');
  const count = await headers.count();
  for (let i = 0; i < count; i++) {
    const header = headers.nth(i);
    const title = (
      await header
        .locator('.title')
        .first()
        .textContent()
        .catch(() => '')
    )?.trim();
    const expanded = (await header.getAttribute('aria-expanded')) === 'true';
    const wanted = title?.toLowerCase() === name.toLowerCase();
    if (wanted !== expanded) await header.click({ position: { x: 24, y: 10 } });
  }
  await sleep(500);
}

async function waitForView(page, name) {
  const deadline = Date.now() + 20000;
  const tree = ['provenance', 'issues'].includes(name.toLowerCase());
  while (Date.now() < deadline) {
    if (tree) {
      if ((await page.locator('.part.sidebar .monaco-list-row').count()) > 0) return;
      if ((await page.locator('.part.sidebar .welcome-view-content').count()) > 0) return;
    } else {
      for (const frame of page.frames()) {
        if (frame === page.mainFrame()) continue;
        const title = await frame.title().catch(() => '');
        if (title !== `Acadus ${name}`) continue;
        const drawn = await frame
          .evaluate(() => (document.getElementById('root')?.textContent?.length ?? 0) > 5)
          .catch(() => false);
        if (drawn) return;
      }
    }
    await sleep(250);
  }
}

async function frameByTitle(page, title) {
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    if ((await frame.title().catch(() => '')) === title) return frame;
  }
  return undefined;
}

/** Performs a UI action the driver asked for. */
async function perform(page, event, ctx = {}) {
  switch (event.op) {
    case 'view':
      await showOnly(page, event.name);
      await waitForView(page, event.name);
      await sleep(700);
      return;
    case 'widen':
      await widenSidebar(page, event.width ?? 430);
      return;
    case 'palette':
      await page.keyboard.press('F1');
      await page.waitForSelector('.quick-input-widget input', { timeout: 10000 });
      if (event.text) await page.keyboard.type(event.text, { delay: 10 });
      await sleep(600);
      return;
    case 'press':
      for (const key of event.keys) {
        await page.keyboard.press(key);
        await sleep(event.delay ?? 300);
      }
      return;
    case 'type':
      await page.keyboard.type(event.text, { delay: 10 });
      return;
    case 'clickText': {
      const frame = await frameByTitle(page, event.frameTitle);
      const target = frame ?? page;
      await target.getByText(event.text, { exact: false }).first().click();
      return;
    }
    case 'clickButton': {
      for (const frame of page.frames()) {
        const button = frame.getByRole('button', { name: event.name, exact: true });
        if ((await button.count().catch(() => 0)) > 0) {
          await button.first().click();
          return;
        }
      }
      throw new Error('no button ' + event.name);
    }
    case 'clickRole': {
      const frame = await frameByTitle(page, event.frameTitle);
      await (frame ?? page).getByRole(event.role, { name: event.name }).first().click();
      return;
    }
    case 'clickInPdf': {
      const frame = await pdfFrame(page);
      const handle = await frame?.evaluateHandle(
        (t) =>
          [...document.querySelectorAll('.textLayer span')].find((s) => s.textContent?.includes(t)),
        event.text,
      );
      const el = handle?.asElement();
      if (!el) return;
      await el.click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
      return;
    }
    case 'typeInPdf': {
      await page.keyboard.type(event.text, { delay: 20 });
      return;
    }
    case 'hoverSelector': {
      await page.locator(event.selector).first().hover();
      await sleep(event.wait ?? 1500);
      return;
    }
    case 'hover':
      await page.mouse.move(event.x, event.y);
      await sleep(900);
      return;
    case 'rightClick':
      await page.mouse.click(event.x, event.y, { button: 'right' });
      await sleep(600);
      return;
    case 'sleep':
      await sleep(event.ms);
      return;
    case 'waitText': {
      // Polls the sidebar (or the webview with the title) until `text` appears; answers the milliseconds since `t0`.
      const deadline = Date.now() + (event.timeout ?? 15000);
      while (Date.now() < deadline) {
        let text;
        if (event.frameTitle) {
          const frame = await frameByTitle(page, event.frameTitle);
          text = (await frame?.evaluate(() => document.body.innerText).catch(() => '')) ?? '';
        } else {
          text =
            (await page
              .locator('.part.sidebar')
              .innerText()
              .catch(() => '')) ?? '';
        }
        if (event.absent ? !text.includes(event.text) : text.includes(event.text))
          return Date.now() - event.t0;
        await sleep(10);
      }
      return null;
    }
    case 'mem':
      return await memory(page, ctx.child?.pid, event);
    default:
      throw new Error(`unknown ui op ${event.op}`);
  }
}

/** The memory of the window: resident size per process type and the JS heap of every frame that has one. */
async function memory(page, mainPid, event) {
  const { stdout } = await exec('ps', ['-axo', 'pid=,ppid=,rss=,command='], {
    maxBuffer: 64 * 1024 * 1024,
  });
  const all = stdout
    .split('\n')
    .map((r) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(r))
    .filter(Boolean)
    .map((m) => ({ pid: +m[1], ppid: +m[2], rssMB: +m[3] / 1024, cmd: m[4] }));
  const mine = new Set([mainPid]);
  for (let changed = true; changed;) {
    changed = false;
    for (const p of all)
      if (!mine.has(p.pid) && mine.has(p.ppid)) (mine.add(p.pid), (changed = true));
  }
  const processes = all
    .filter((p) => mine.has(p.pid))
    .map((p) => ({
      pid: p.pid,
      type: /--type=(\S+)/.exec(p.cmd)?.[1] ?? 'main',
      sub: /--utility-sub-type=(\S+)/.exec(p.cmd)?.[1] ?? '',
      rssMB: Math.round(p.rssMB),
    }));
  const frames = [];
  for (const frame of page.frames()) {
    const info = await frame
      .evaluate(() => ({
        title: document.title,
        heapMB: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576),
        domNodes: document.getElementsByTagName('*').length,
      }))
      .catch(() => null);
    if (info && info.title) frames.push(info);
  }
  const result = { label: event.label, processes, frames };
  appendFileSync(path.join(outDir, 'perf-memory.jsonl'), JSON.stringify(result) + '\n');
  return result;
}

async function pdfFrame(page) {
  for (const f of page.frames()) {
    if (await f.$('#viewer').catch(() => null)) return f;
  }
  return undefined;
}

const reused = new Map();
async function runSession(session, theme, { reuse = '' } = {}) {
  const prepared = reuse && reused.has(reuse) ? reused.get(reuse).prepared : await prepare(session);
  const run =
    reuse && reused.has(reuse) ? reused.get(reuse).run : mkdtempSync(path.join(scratch, 'r-'));
  if (reuse) reused.set(reuse, { prepared, run });
  rmSync(path.join(run, 'events.jsonl'), { force: true });
  for (const f of existsSync(run) ? readdirSync(run) : [])
    if (f.startsWith('ack-')) rmSync(path.join(run, f));
  const userData = path.join(run, 'ud');
  const extensions = path.join(run, 'ext');
  mkdirSync(path.join(userData, 'User'), { recursive: true });
  mkdirSync(extensions, { recursive: true });
  const events = path.join(run, 'events.jsonl');
  writeFileSync(
    path.join(userData, 'User', 'settings.json'),
    JSON.stringify({
      'workbench.colorTheme': THEMES[theme],
      'workbench.startupEditor': 'none',
      'workbench.tips.enabled': false,
      'workbench.secondarySideBar.defaultVisibility': 'hidden',
      'workbench.layoutControl.enabled': false,
      'chat.disableAIFeatures': true,
      'chat.commandCenter.enabled': false,
      'update.mode': 'none',
      'telemetry.telemetryLevel': 'off',
      'extensions.ignoreRecommendations': true,
      'security.workspace.trust.enabled': false,
      'window.restoreWindows': 'none',
      'window.zoomLevel': 0,
      'window.commandCenter': false,
      'editor.minimap.enabled': false,
      'editor.fontSize': 13,
      // No window may reach a real model: the engines point at a program that exits at once, the AI rewrite is off,
      // the HTTP endpoint is a closed port and the default engine is the fake one (application-scope settings
      // are only read from the user settings).
      'acadus.ai.backend': 'none',
      'acadus.ai.http.baseUrl': 'http://127.0.0.1:9',
      'acadus.agents.defaultEngine': 'fake',
      'acadus.agents.roles': {},
      'acadus.agents.claudeCli.executablePath': '/usr/bin/false',
      'acadus.agents.codex.executablePath': '/usr/bin/false',
      'acadus.citations.claudeExecutablePath': '/usr/bin/false',
      'acadus.zotero.localApiBaseUrl': 'http://127.0.0.1:9',
      'git.openRepositoryInParentFolders': 'never',
    }),
  );
  const extensionPaths =
    session === 'demo' ? [prepareViewsHarness(root)] : [path.join(root, 'packages', 'extension')];
  const port = await freePort();
  const child = spawn(
    bin,
    [
      ...extensionPaths.map((p) => `--extensionDevelopmentPath=${p}`),
      `--extensionDevelopmentPath=${driverDir}`,
      `--user-data-dir=${userData}`,
      `--extensions-dir=${extensions}`,
      `--remote-debugging-port=${port}`,
      '--new-window',
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-workspace-trust',
      prepared.project,
    ],
    {
      stdio: 'ignore',
      env: {
        ...process.env,
        ACADUS_SESSION: session,
        ACADUS_PERF_RUN: process.env.ACADUS_PERF_RUN ?? '',
        ACADUS_SPAWNED_AT: String(Date.now()),
        ACADUS_CAPTURE_DIR: run,
        ACADUS_CAPTURE_ONLY: only,
        ACADUS_CAPTURE_IDS: JSON.stringify(prepared.ids),
        ACADUS_HARNESS_PROJECT: prepared.project,
        ACADUS_USER: 'tester@example.org',
        ACADUS_FORBID_REAL_ENGINES: '1',
      },
    },
  );
  let browser;
  let done = false;
  const taken = [];
  try {
    for (let i = 0; i < 100 && !browser; i++) {
      try {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      } catch {
        await sleep(300);
      }
    }
    if (!browser) throw new Error('could not attach to VS Code');
    let page;
    for (let i = 0; i < 100 && !page; i++) {
      page = browser
        .contexts()[0]
        ?.pages()
        .find((p) => !p.url().startsWith('devtools'));
      if (!page) await sleep(300);
    }
    page.on('console', (m) =>
      appendFileSync(path.join(run, 'console.log'), `[${m.type()}] ${m.text()}\n`),
    );
    page.on('pageerror', (e) =>
      appendFileSync(path.join(run, 'console.log'), `[pageerror] ${e.message}\n`),
    );
    await page.waitForSelector('.monaco-workbench', { timeout: 60000 });
    await page
      .setViewportSize({ width: WIDTH, height: HEIGHT })
      .catch((e) => console.warn('viewport:', e.message));
    await sleep(1000);
    let seen = 0;
    const deadline = Date.now() + 600_000;
    while (!done && Date.now() < deadline) {
      await sleep(80);
      if (!existsSync(events)) continue;
      const lines = readFileSync(events, 'utf8').split('\n').filter(Boolean);
      for (; seen < lines.length; seen++) {
        const event = JSON.parse(lines[seen]);
        const ack = path.join(run, `ack-${event.n}`);
        let ackValue = null;
        try {
          if (event.kind === 'shot') {
            const base = event.name.startsWith(`${session}-`)
              ? event.name
              : `${session}-${event.name}`;
            const file = path.join(outDir, `${base}-${theme}.png`);
            await page.screenshot({
              path: file,
              scale: 'css',
              clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT },
            });
            taken.push(file);
          } else if (event.kind === 'ui') {
            ackValue = (await perform(page, event, { child })) ?? null;
          } else if (event.kind === 'error') {
            console.error(`[${session}/${theme}] ${event.name}: ${event.message}`);
          } else if (event.kind === 'info') {
            console.log(`[${session}/${theme}] ${event.name}: ${JSON.stringify(event.value)}`);
          } else if (event.kind === 'done') {
            done = true;
          }
        } catch (error) {
          console.error(
            `[${session}/${theme}] ${event.kind} ${event.name ?? event.op}: ${String(error).slice(0, 200)}`,
          );
        }
        if (event.n !== undefined) writeFileSync(ack, JSON.stringify(ackValue));
      }
    }
    const size = await page.evaluate(() => [window.innerWidth, window.innerHeight]).catch(() => []);
    console.log(
      `${session}/${theme}: ${done ? 'done' : 'TIMED OUT'}, ${taken.length} screenshots, window ${size.join('x')}`,
    );
  } finally {
    await browser?.close().catch(() => {});
    child.kill('SIGTERM');
    await sleep(1200);
    try {
      process.kill(child.pid, 'SIGKILL');
    } catch {
      // Already gone.
    }
    await exec('pkill', ['-f', `acadus-kb --kb ${prepared.project}`]).catch(() => undefined);
    if (existsSync(path.join(run, 'console.log')) && argv.includes('--console')) {
      console.log(readFileSync(path.join(run, 'console.log'), 'utf8').slice(0, 6000));
    }
    if (!argv.includes('--keep') && !reuse) rmSync(prepared.dir, { recursive: true, force: true });
  }
  return done;
}

let ok = true;
try {
  for (const theme of themes) {
    for (const session of sessions) {
      if (session === 'perf-activate' || session === 'perf-empty') {
        // Cold: a fresh profile. Warm: the same profile and folder again, twice.
        process.env.ACADUS_PERF_RUN = 'cold';
        ok = (await runSession(session, theme, { reuse: session })) && ok;
        for (const n of [1, 2]) {
          process.env.ACADUS_PERF_RUN = `warm${n}`;
          ok = (await runSession(session, theme, { reuse: session })) && ok;
        }
      } else ok = (await runSession(session, theme)) && ok;
    }
  }
} finally {
  if (!argv.includes('--keep')) rmSync(scratch, { recursive: true, force: true });
}
process.exit(ok ? 0 : 1);
