#!/usr/bin/env node
// Launches VS Code 1.146 with this extension, runs a scenario (see src/bench.ts), samples process memory,
// and takes screenshots over the Chrome DevTools protocol when the scenario writes a `shot:*` marker.
//
//   node scripts/run-vscode.mjs --scenario scripts/scenarios/open-long.json --theme dark --retain 0 --out .bench/run1 \
//        --folder /tmp/f4spike/long2 --open /tmp/f4spike/long2/main.tex
//
// Needs: a built extension (npm run build), the VS Code binary (VSCODE_BIN or the macOS default), playwright-core.
import { spawn, execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { mkdtempSync, existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright-core';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : '1']] : acc), []));
const out = resolve(args.out ?? '.bench/run');
const theme = args.theme === 'light' ? 'Default Light Modern' : args.theme === 'hc' ? 'Default High Contrast' : 'Default Dark Modern';
const bin = process.env.VSCODE_BIN ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const shotDir = resolve(args.shots ?? out);
const keepAlive = args.keep === '1';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
mkdirSync(shotDir, { recursive: true });
// Short paths: the IPC socket in the user data dir is limited to about 100 characters.
const tmp = mkdtempSync(join(tmpdir(), 'acx-'));
const ud = join(tmp, 'ud');
const ext = join(tmp, 'ext');
mkdirSync(join(ud, 'User'), { recursive: true });
mkdirSync(ext, { recursive: true });
writeFileSync(
  join(ud, 'User/settings.json'),
  JSON.stringify({
    'workbench.colorTheme': theme,
    'workbench.startupEditor': 'none',
    'workbench.tips.enabled': false,
    'workbench.secondarySideBar.defaultVisibility': 'hidden',
    'chat.disableAIFeatures': true,
    'update.mode': 'none',
    'telemetry.telemetryLevel': 'off',
    'extensions.ignoreRecommendations': true,
    'security.workspace.trust.enabled': false,
    'window.restoreWindows': 'none',
    'files.autoSave': 'off',
    'editor.minimap.enabled': false,
    'window.zoomLevel': Number(args.zoom ?? 0),
    ...(args.settings ? JSON.parse(args.settings) : {}),
  }),
);

const port = await new Promise((res) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => res(p));
  });
});

const events = join(out, 'events.jsonl');
const env = {
  ...process.env,
  ACADUS_SPIKE_BENCH_DIR: out,
  ...(args.scenario ? { ACADUS_SPIKE_SCENARIO: resolve(args.scenario) } : {}),
  ...(args.retain !== undefined ? { ACADUS_SPIKE_RETAIN: args.retain } : {}),
  ...(args.notext ? { ACADUS_SPIKE_NO_TEXT: '1' } : {}),
  ...(args.trim ? { ACADUS_SPIKE_TRIM_MS: args.trim } : {}),
};
const cliArgs = [
  `--extensionDevelopmentPath=${resolve('.')}`,
  `--user-data-dir=${ud}`,
  `--extensions-dir=${ext}`,
  `--remote-debugging-port=${port}`,
  '--new-window',
  '--skip-welcome',
  '--skip-release-notes',
  '--disable-workspace-trust',
  ...(args.folder ? [args.folder] : []),
  ...(args.open ? args.open.split(',') : []),
];
const startedAt = Date.now();
const child = spawn(bin, cliArgs, { env, stdio: 'ignore' });
const mainPid = child.pid;

function procs() {
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n');
  const all = rows
    .map((r) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(r))
    .filter(Boolean)
    .map((m) => ({ pid: +m[1], ppid: +m[2], rssMB: +m[3] / 1024, cmd: m[4] }));
  const mine = new Set([mainPid]);
  for (let changed = true; changed; ) {
    changed = false;
    for (const p of all) if (!mine.has(p.pid) && mine.has(p.ppid)) (mine.add(p.pid), (changed = true));
  }
  return all
    .filter((p) => mine.has(p.pid))
    .map((p) => ({
      pid: p.pid,
      type: /--type=(\S+)/.exec(p.cmd)?.[1] ?? 'main',
      sub: /--utility-sub-type=(\S+)/.exec(p.cmd)?.[1],
      rssMB: Math.round(p.rssMB),
    }));
}

const samples = [];
const sample = (label) => {
  try {
    const s = { t: Date.now(), label, procs: procs() };
    samples.push(s);
    appendFileSync(join(out, 'samples.jsonl'), JSON.stringify(s) + '\n');
  } catch {}
};
const sampler = setInterval(() => sample(''), 500);

let browser;
let page;
if (args.attach !== '0') {
  for (let i = 0; i < 100 && !browser; i++) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  if (!browser) throw new Error('could not attach to VS Code');
  for (let i = 0; i < 100 && !page; i++) {
    page = browser.contexts()[0]?.pages()[0];
    if (!page) await new Promise((r) => setTimeout(r, 300));
  }
  if (!page) throw new Error('no VS Code window');
  page.on('console', (m) => appendFileSync(join(out, 'console.log'), `[${m.type()}] ${m.text()}\n`));
  page.on('pageerror', (e) => appendFileSync(join(out, 'console.log'), `[pageerror] ${e.message}\n`));


}
// --trace: logs console output, exceptions and failed requests of every iframe and worker target (webviews, pdf.js worker)
// to trace.log, through a raw DevTools websocket. Useful when something inside a webview stalls.
async function startTrace() {
  const info = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const ws = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const send = (method, params = {}, sessionId) => ws.send(JSON.stringify({ id: ++id, method, params, ...(sessionId ? { sessionId } : {}) }));
  const log = (m) => appendFileSync(join(out, 'trace.log'), m + '\n');
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Target.attachedToTarget') {
      const sid = m.params.sessionId;
      log(`attached ${m.params.targetInfo.type} ${m.params.targetInfo.url.slice(0, 80)}`);
      for (const method of ['Runtime.enable', 'Log.enable', 'Network.enable']) send(method, {}, sid);
      send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sid);
    } else if (m.method === 'Runtime.consoleAPICalled') log(`[${m.params.type}] ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300)}`);
    else if (m.method === 'Runtime.exceptionThrown') log(`[exception] ${m.params.exceptionDetails.text} ${m.params.exceptionDetails.exception?.description ?? ''}`.slice(0, 400));
    else if (m.method === 'Log.entryAdded') log(`[log:${m.params.entry.level}] ${m.params.entry.text} ${m.params.entry.url ?? ''}`.slice(0, 300));
    else if (m.method === 'Network.requestWillBeSent') log(`[req] ${Date.now() % 1000000} ${m.params.request.url.slice(0, 140)}`);
    else if (m.method === 'Network.loadingFailed') log(`[reqfail] ${Date.now() % 1000000} ${m.params.errorText} ${m.params.blockedReason ?? ''}`);
    else if (m.method === 'Network.responseReceived') log(`[res] ${Date.now() % 1000000} ${m.params.response.status} ${m.params.response.url.slice(0, 140)}`);
  };
  send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
}
if (args.trace) await startTrace();

async function clickInWebview(page, text, modifier) {
  for (const f of page.frames()) {
    const has = await f.$('#viewer').catch(() => null);
    if (!has) continue;
    const span = f.locator('.textLayer span', { hasText: text }).first();
    await span.click({ modifiers: [modifier], timeout: 5000 });
    return;
  }
  appendFileSync(join(out, 'console.log'), `[harness] no viewer frame for click on ${text}\n`);
}

let seen = 0;
let done = false;
const deadline = Date.now() + Number(args.timeout ?? 240) * 1000;
while (!done && Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 100));
  if (!existsSync(events)) continue;
  const lines = readFileSync(events, 'utf8').split('\n').filter(Boolean);
  for (; seen < lines.length; seen++) {
    const ev = JSON.parse(lines[seen]);
    if (ev.kind === 'marker') {
      sample(ev.name);
      if (ev.name.startsWith('click:') && page) {
        // click:<modifier>:<text>  e.g. click:meta:Abstract. Clicks the first text-layer span containing the text.
        const [, mod, ...rest] = ev.name.split(':');
        await clickInWebview(page, rest.join(':'), mod === 'meta' ? 'Meta' : 'Control');
      }
      if (ev.name.startsWith('shot:')) {
        const name = ev.name.slice(5);
        if (page) await page.screenshot({ path: join(shotDir, `${name}.png`), scale: 'device' });
      }
    }
    if (ev.kind === 'scenario-done') done = true;
  }
}
sample('end');
clearInterval(sampler);
if (!keepAlive) {
  await browser?.close().catch(() => {});
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 1500));
  try { process.kill(mainPid, 'SIGKILL'); } catch {}
}
rmSync(tmp, { recursive: true, force: true });
console.log(JSON.stringify({ out, done, wallMs: Date.now() - startedAt }));
process.exit(done ? 0 : 1);
