#!/usr/bin/env node
// Takes the screenshots of the knowledge base tab, the trajectory panel and the plan and record banners in VS Code
// with the light, dark and high contrast themes, on a temporary copy of acadus-plugin/examples/iris-classification
// (which has a literature/ knowledge base). The copy gets an idea in the knowledge base (through the acadus-kb CLI,
// which calls no model), and a plan, an implementation record and an experiment in .acadus/. It loads the real
// extension (packages/extension) and a dev extension that drives it (extension.ts here), attaches over the
// DevTools protocol, and photographs the window each time the dev extension writes a shot marker. The approach is
// the one of docs/spikes/pdf-viewer.md and test/screenshots/run.mjs.
//
//   npm run build                                   (extension and webviews)
//   node packages/extension/test/screenshots/kb/run.mjs [--theme light|dark|hc|all] [--only a,b] [--out docs/screenshots/kb]
//
// Needs the `code` binary (VSCODE_BIN overrides the macOS default), playwright-core, the acadus-kb CLI on the PATH
// (or ACADUS_KB_BIN), and the plugin checkout (ACADUS_PLUGIN_PATH, default ../acadus-plugin next to the repository).
// Never touches a knowledge base outside the temporary copy.
import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout } from 'node:timers';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const exec = promisify(execFile);
const here = import.meta.dirname;
const extensionRoot = path.resolve(here, '..', '..', '..');
const repoRoot = path.resolve(extensionRoot, '..', '..');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && argv[at + 1] && !argv[at + 1].startsWith('--') ? argv[at + 1] : fallback;
};
const themes = {
  light: 'Default Light Modern',
  dark: 'Default Dark Modern',
  hc: 'Default High Contrast',
};
const selected = arg('theme', 'all') === 'all' ? Object.keys(themes) : [arg('theme', 'all')];
const only = arg('only', '');
const outDir = path.resolve(arg('out', path.join(repoRoot, 'docs', 'screenshots', 'kb')));
const bin = process.env.VSCODE_BIN ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const kbBin = process.env.ACADUS_KB_BIN ?? 'acadus-kb';
mkdirSync(outDir, { recursive: true });

const pluginRoot = [
  process.env.ACADUS_PLUGIN_PATH,
  path.resolve(repoRoot, '..', 'acadus-plugin'),
  path.resolve(repoRoot, '..', '..', '..', 'acadus-plugin'),
].find(
  (candidate) => candidate && existsSync(path.join(candidate, 'examples', 'iris-classification')),
);
if (!pluginRoot) throw new Error('The plugin checkout is not found. Set ACADUS_PLUGIN_PATH.');

// Short paths: the IPC socket in the user data directory is limited to about 100 characters.
const scratch = mkdtempSync(path.join(tmpdir(), 'acs-'));

const IDEA_STATEMENT =
  'A fixed search budget is better spent on many cheap, early-stopped trials than on a few full ones.';

/** Runs acadus-kb on the copy's knowledge base and returns the last JSON line it printed. */
async function kb(project, ...args) {
  const { stdout } = await exec(kbBin, ['--kb', path.join(project, 'literature'), '-q', ...args], {
    env: { ...process.env, ACADUS_USER: 'tester@example.org' },
  });
  const last = stdout.trim().split('\n').filter(Boolean).at(-1) ?? '{}';
  return JSON.parse(last);
}

/** The id of the thing a command created: the first string `id` or `idea_id` in the answer. */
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

/** The copy of the example with an idea, its grounding and a plan, an implementation and an experiment. */
async function prepareProject() {
  const project = path.join(scratch, 'iris');
  cpSync(path.join(pluginRoot, 'examples', 'iris-classification'), project, { recursive: true });
  // Ideation is an extension of acadus-kb that a knowledge base turns on once.
  await kb(project, 'extensions', 'enable', 'ideation');
  const created = await kb(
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
  if (!idea) throw new Error(`acadus-kb did not return an idea id: ${JSON.stringify(created)}`);
  await kb(project, 'ideation', 'edit', idea, '--statement', IDEA_STATEMENT);
  await kb(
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
  await kb(project, 'ideation', 'session', 'new', '--title', 'Is early stopping enough?');
  const second = await kb(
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
  void second;

  const plan = 'plan-search-budget-probe-m4n8r1';
  const record = 'impl-search-budget-probe-k3x9q2';
  const base = '0123456789abcdef0123456789abcdef01234567';
  const head = '89abcdef0123456789abcdef0123456789abcdef';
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
        base_commit: base,
        head_commit: head,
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
  mkdirSync(path.join(project, '.vscode'), { recursive: true });
  writeFileSync(
    path.join(project, '.vscode', 'settings.json'),
    JSON.stringify({ 'acadus.latex.pdfSync': 'off' }),
  );
  return { project, ids: { idea, plan, record } };
}

const { project, ids } = await prepareProject();

const devExtension = path.join(scratch, 'dev');
mkdirSync(devExtension, { recursive: true });
const manifest = JSON.parse(readFileSync(path.join(extensionRoot, 'package.json'), 'utf8'));
writeFileSync(
  path.join(devExtension, 'package.json'),
  JSON.stringify({
    name: 'acadus-kb-shots',
    publisher: 'acadus',
    version: '0.0.0',
    engines: { vscode: manifest.engines.vscode },
    main: './extension.js',
    activationEvents: ['onStartupFinished'],
  }),
);
await build({
  entryPoints: [path.join(here, 'extension.ts')],
  outfile: path.join(devExtension, 'extension.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['vscode'],
  logLevel: 'error',
});

async function freePort() {
  return new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function runTheme(theme) {
  const run = mkdtempSync(path.join(scratch, 'r-'));
  const userData = path.join(run, 'ud');
  const extensions = path.join(run, 'ext');
  const shotsDir = path.join(run, 'shots');
  for (const dir of [path.join(userData, 'User'), extensions, shotsDir])
    mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(userData, 'User', 'settings.json'),
    JSON.stringify({
      'workbench.colorTheme': themes[theme],
      'workbench.startupEditor': 'none',
      'workbench.tips.enabled': false,
      'workbench.activityBar.location': 'hidden',
      'workbench.statusBar.visible': false,
      'workbench.layoutControl.enabled': false,
      'workbench.editor.showTabs': 'multiple',
      'window.commandCenter': false,
      'window.menuBarVisibility': 'hidden',
      'window.restoreWindows': 'none',
      'workbench.secondarySideBar.defaultVisibility': 'hidden',
      'workbench.panel.showLabels': false,
      'chat.disableAIFeatures': true,
      'update.mode': 'none',
      'telemetry.telemetryLevel': 'off',
      'extensions.ignoreRecommendations': true,
      'security.workspace.trust.enabled': false,
      'editor.minimap.enabled': false,
      'editor.codeLens': true,
      'window.zoomLevel': 0,
    }),
  );
  const port = await freePort();
  const events = path.join(run, 'events.jsonl');
  const child = spawn(
    bin,
    [
      `--extensionDevelopmentPath=${extensionRoot}`,
      `--extensionDevelopmentPath=${devExtension}`,
      `--user-data-dir=${userData}`,
      `--extensions-dir=${extensions}`,
      `--remote-debugging-port=${port}`,
      '--new-window',
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-workspace-trust',
      project,
    ],
    {
      env: {
        ...process.env,
        ACADUS_SHOT_DIR: run,
        ACADUS_SHOT_ONLY: only,
        ACADUS_SHOT_IDS: JSON.stringify(ids),
        // The copy has no git user, which the ideation pages of acadus-kb ask for.
        ACADUS_USER: 'tester@example.org',
        // No window may reach a real model (docs/agent-brief.md, "Never reach a real model")
        ACADUS_FORBID_REAL_ENGINES: '1',
      },
      stdio: 'ignore',
    },
  );
  let browser;
  for (let i = 0; i < 100 && !browser; i++) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  if (!browser) throw new Error('could not attach to VS Code');
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    page = browser.contexts()[0]?.pages()[0];
    if (!page) await new Promise((r) => setTimeout(r, 300));
  }
  page.on('console', (m) =>
    appendFileSync(path.join(run, 'console.log'), `[${m.type()}] ${m.text()}\n`),
  );
  let seen = 0;
  let done = false;
  const taken = [];
  const deadline = Date.now() + 360_000;
  while (!done && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    if (!existsSync(events)) continue;
    const lines = readFileSync(events, 'utf8').split('\n').filter(Boolean);
    for (; seen < lines.length; seen++) {
      const event = JSON.parse(lines[seen]);
      if (event.kind === 'shot') {
        const file = path.join(outDir, `${event.name}-${theme}.png`);
        await page.screenshot({ path: file, scale: 'device' });
        taken.push(file);
        writeFileSync(path.join(run, `ack-${event.name}`), '');
      } else if (event.kind === 'error') {
        console.error(`[${theme}] ${event.name}: ${event.message}`);
      } else if (event.kind === 'done') {
        done = true;
      }
    }
  }
  await browser.close().catch(() => {});
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 1500));
  try {
    process.kill(child.pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
  console.log(`${theme}: ${done ? 'done' : 'timed out'}, ${taken.length} screenshots`);
  return done;
}

let ok = true;
try {
  for (const theme of selected) ok = (await runTheme(theme)) && ok;
} finally {
  rmSync(scratch, { recursive: true, force: true });
  // The knowledge base servers the extension started end with the window; make sure none is left.
  await exec('pkill', ['-f', `acadus-kb --kb ${project}`]).catch(() => undefined);
}
process.exit(ok ? 0 : 1);
