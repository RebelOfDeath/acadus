#!/usr/bin/env node
// Takes the screenshots of the PDF viewer in the light, dark and high contrast themes and measures the memory of the
// viewer on a long document. It starts VS Code with the test host (out/pdf-host), attaches Playwright over the Chrome
// DevTools protocol, and follows a scenario (scenarios/*.json) that the host performs; the host writes marker lines to a
// file and this script reacts to them:
//
//   shot:<name>            screenshot of the window, saved as <name>.png
//   click:<meta|ctrl>:<t>  a Cmd or Ctrl click on the first text-layer span that contains <t> (inverse SyncTeX)
//   type:<text>            types <text> into the focused field of the viewer
//   scrollrun:<px>:<px/s>  scrolls the page column from the top by <px> at <px/s>, as a reader would
//   mem:<label>            records the memory of the processes of the window
//
//   npm run build
//   node packages/extension/test/pdf/screenshots.mjs --out ../docs/images/vscode/pdf            (all themes)
//   node packages/extension/test/pdf/screenshots.mjs --theme dark --scenario memory --out /tmp/mem
//
// Environment: ACADUS_VSCODE_PATH (default: the macOS install).
/* global document, performance, requestAnimationFrame */
import { chromium } from 'playwright-core';
import { clearInterval, setInterval, setTimeout } from 'node:timers';
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import { assembleHost, makeProject } from './runPdfTests.mjs';

const run = promisify(execFile);
const here = path.dirname(new URL(import.meta.url).pathname);
const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (acc, a, i, all) =>
        a.startsWith('--')
          ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : '1']]
          : acc,
      [],
    ),
);
const bin =
  process.env.ACADUS_VSCODE_PATH ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const themes = {
  light: 'Default Light Modern',
  dark: 'Default Dark Modern',
  hc: 'Default High Contrast',
};
const selected = args.theme ? [args.theme] : Object.keys(themes);
const scenarioName = args.scenario ?? 'screens';
const outDir = path.resolve(
  args.out ?? path.join(here, '..', '..', '..', '..', '..', 'docs', 'images', 'vscode', 'pdf'),
);
mkdirSync(outDir, { recursive: true });

/** The PDF files that the scenarios open and the project does not have. */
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

async function freePort() {
  return new Promise((res) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });
}

function processes(mainPid) {
  return new Promise((resolve) => {
    execFile(
      'ps',
      ['-axo', 'pid=,ppid=,rss=,command='],
      { maxBuffer: 64 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return resolve([]);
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
        resolve(
          all
            .filter((p) => mine.has(p.pid))
            .map((p) => ({
              pid: p.pid,
              type: /--type=(\S+)/.exec(p.cmd)?.[1] ?? 'main',
              rssMB: Math.round(p.rssMB),
            })),
        );
      },
    );
  });
}

async function viewerFrame(page) {
  for (const f of page.frames()) {
    const has = await f.$('#viewer').catch(() => null);
    if (has) return f;
  }
  return undefined;
}

async function runTheme(theme, project, hostDir) {
  const scratch = await mkdtemp('/tmp/acx-');
  const ud = path.join(scratch, 'ud');
  const ext = path.join(scratch, 'ext');
  mkdirSync(path.join(ud, 'User'), { recursive: true });
  mkdirSync(ext, { recursive: true });
  writeFileSync(
    path.join(ud, 'User', 'settings.json'),
    JSON.stringify({
      'workbench.colorTheme': themes[theme],
      'workbench.startupEditor': 'none',
      'workbench.tips.enabled': false,
      'workbench.secondarySideBar.defaultVisibility': 'hidden',
      'chat.disableAIFatures': true,
      'chat.disableAIFeatures': true,
      'update.mode': 'none',
      'telemetry.telemetryLevel': 'off',
      'extensions.ignoreRecommendations': true,
      'security.workspace.trust.enabled': false,
      'window.restoreWindows': 'none',
      'files.autoSave': 'off',
      'editor.minimap.enabled': false,
      'window.zoomLevel': 0,
    }),
  );
  const raw = await readFile(path.join(here, 'scenarios', `${scenarioName}.json`), 'utf8');
  const scenarioFile = path.join(scratch, 'scenario.json');
  await writeFile(
    scenarioFile,
    raw.replaceAll('__THEME__', theme).replaceAll('__PROJECT__', project),
  );
  const events = path.join(scratch, 'events.jsonl');
  const port = await freePort();
  const child = spawn(
    bin,
    [
      `--extensionDevelopmentPath=${hostDir}`,
      `--user-data-dir=${ud}`,
      `--extensions-dir=${ext}`,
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
        ACADUS_PDF_SCENARIO: scenarioFile,
        ACADUS_PDF_EVENTS: events,
        ACADUS_FORBID_REAL_ENGINES: '1',
      },
      stdio: 'ignore',
    },
  );
  const samples = [];
  const sample = async (label) => {
    const procs = await processes(child.pid);
    samples.push({ t: Date.now(), label, procs });
  };
  const sampler = setInterval(() => void sample(''), 500);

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
  const shots = [];
  const memory = [];

  /** One marker of the scenario. */
  async function handle(name) {
    const [kind, ...rest] = name.split(':');
    const arg = rest.join(':');
    if (kind === 'shot') {
      await page.screenshot({ path: path.join(outDir, `${arg}.png`), scale: 'css' });
      shots.push(`${arg}.png`);
    } else if (kind === 'click') {
      const [mod, ...t] = arg.split(':');
      const frame = await viewerFrame(page);
      await frame
        ?.locator('.textLayer span', { hasText: t.join(':') })
        .first()
        .click({ modifiers: [mod === 'meta' ? 'Meta' : 'Control'], timeout: 5000 });
    } else if (kind === 'type') {
      const frame = await viewerFrame(page);
      await frame?.locator('#pdf-find-input').pressSequentially(arg, { delay: 30 });
    } else if (kind === 'mem') {
      await sample(arg);
      memory.push({ label: arg, procs: samples.at(-1).procs });
    } else if (kind === 'scrollrun') {
      const [distance, speed] = arg.split(':').map(Number);
      const frame = await viewerFrame(page);
      const result = await frame?.evaluate(
        ([dist, pxPerSec]) =>
          new Promise((resolve) => {
            const v = document.getElementById('viewer');
            v.scrollTop = 0;
            const dts = [];
            let last = performance.now();
            let canvasPeak = 0;
            const start = last;
            const tick = (now) => {
              dts.push(now - last);
              last = now;
              v.scrollTop = Math.min(((now - start) / 1000) * pxPerSec, dist);
              canvasPeak = Math.max(canvasPeak, document.querySelectorAll('canvas').length);
              if (v.scrollTop >= dist || now - start > 30_000) {
                dts.sort((a, b) => a - b);
                resolve({
                  frames: dts.length,
                  p95: dts[Math.floor(dts.length * 0.95)],
                  max: dts.at(-1),
                  canvasPeak,
                  pages: document.querySelectorAll('.page').length,
                });
              } else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          }),
        [distance, speed],
      );
      memory.push({ label: `scrollrun ${distance}px at ${speed}px/s`, scroll: result });
    }
  }

  let seen = 0;
  let done = false;
  const deadline = Date.now() + 240_000;
  while (!done && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    if (!existsSync(events)) continue;
    const lines = readFileSync(events, 'utf8').split('\n').filter(Boolean);
    for (; seen < lines.length; seen++) {
      const ev = JSON.parse(lines[seen]);
      if (ev.kind === 'scenario-done') done = true;
      if (ev.kind !== 'marker') continue;
      await handle(ev.name);
      // The scenario waits for this file before it goes on, so a screenshot shows the moment it was asked for.
      writeFileSync(`${events}.ack${ev.n}`, '');
    }
  }
  await sample('end');
  clearInterval(sampler);
  // The webview is the renderer process that appeared last: the window's own renderer is there from the start.
  const renderers = new Map();
  samples.forEach((smp, index) => {
    for (const p of smp.procs.filter((q) => q.type === 'renderer')) {
      const entry = renderers.get(p.pid) ?? {
        pid: p.pid,
        appearedAt: index,
        first: p.rssMB,
        peak: 0,
      };
      entry.peak = Math.max(entry.peak, p.rssMB);
      renderers.set(p.pid, entry);
    }
  });
  const webview = [...renderers.values()].sort((a, b) => b.appearedAt - a.appearedAt)[0];
  const summary = {
    theme,
    scenario: scenarioName,
    done,
    shots,
    webviewFirstRssMB: webview?.first ?? 0,
    webviewPeakRssMB: webview?.peak ?? 0,
    memory,
  };
  writeFileSync(
    path.join(outDir, `${scenarioName}-${theme}.json`),
    JSON.stringify(summary, null, 2),
  );
  await browser.close().catch(() => undefined);
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 1500));
  try {
    process.kill(child.pid, 'SIGKILL');
  } catch {
    /* already gone */
  }
  rmSync(scratch, { recursive: true, force: true });
  return summary;
}

const hostDir = await assembleHost();
for (const theme of selected) {
  // Each theme gets its own copy of the project, compiled in place: the SyncTeX data names the folder it was compiled in.
  const project = await makeProject();
  try {
    await writeFile(
      path.join(project, 'paper', 'needs-symbol.pdf'),
      onePagePdf(
        '<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>',
        'BT /F1 18 Tf 20 100 Td (abc) Tj ET',
      ),
      'latin1',
    );
    if (scenarioName === 'memory') {
      const chapters = Array.from(
        { length: 112 },
        (_, i) => `\\section{Part ${i + 1}}\nLorem ipsum ${i}. \\newpage\n`,
      ).join('');
      await writeFile(
        path.join(project, 'paper', 'long.tex'),
        `\\documentclass{article}\n\\begin{document}\n${chapters}\\end{document}\n`,
      );
      await run('latexmk', ['-pdf', '-synctex=1', '-interaction=nonstopmode', 'long.tex'], {
        cwd: path.join(project, 'paper'),
      });
    }
    console.log(JSON.stringify(await runTheme(theme, project, hostDir)));
  } finally {
    await rm(project, { recursive: true, force: true });
  }
}
