// Playwright over CDP: clicks the help button in the title of each Acadus view and reports the page text that follows.
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..', '..', '..');
const tmp = mkdtempSync(path.join(tmpdir(), 'acadus-drive-'));
const project = path.join(tmp, 'iris');
cpSync('/Users/roham.koohestani/Desktop/JetBrains/acadus/acadus-plugin/examples/iris-classification', project, { recursive: true });
mkdirSync(path.join(tmp, 'ud', 'User'), { recursive: true });
writeFileSync(path.join(tmp, 'ud', 'User', 'settings.json'), JSON.stringify({ 'workbench.startupEditor': 'none', 'chat.disableAIFeatures': true, 'update.mode': 'none', 'telemetry.telemetryLevel': 'off', 'window.restoreWindows': 'none', 'security.workspace.trust.enabled': false }));
await build({ entryPoints: [path.join(here, 'wait.ts')], outfile: path.join(tmp, 'wait.cjs'), bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], logLevel: 'error' });
writeFileSync(path.join(tmp, 'index.cjs'), `exports.run = () => require(${JSON.stringify(path.join(tmp, 'wait.cjs'))}).run();`);
const port = await new Promise((res) => { const s = createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
rmSync('/tmp/auditB/stop', { force: true });
const child = spawn('/Applications/Visual Studio Code.app/Contents/MacOS/Code', [
  `--extensionDevelopmentPath=${path.join(repo, 'packages', 'extension')}`, `--extensionTestsPath=${path.join(tmp, 'index.cjs')}`,
  `--user-data-dir=${path.join(tmp, 'ud')}`, `--extensions-dir=${path.join(tmp, 'ext')}`, `--remote-debugging-port=${port}`,
  '--disable-extensions', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--new-window', project,
], { stdio: 'ignore' });
let browser;
for (let i = 0; i < 100 && !browser; i += 1) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); } catch { await new Promise((r) => setTimeout(r, 300)); } }
let page;
for (let i = 0; i < 100 && !page; i += 1) { page = browser.contexts()[0]?.pages()[0]; if (!page) await new Promise((r) => setTimeout(r, 300)); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(6000);
const out = {};
try {
  await page.screenshot({ path: '/tmp/auditB/shot-0.png' });
  // open the Acadus view container
  const act = page.locator('.activitybar [aria-label^="Acadus"]').first();
  await act.click({ timeout: 10000 }).catch((e) => { out.activityBarError = String(e).slice(0, 200); });
  await sleep(2000);
  await page.screenshot({ path: '/tmp/auditB/shot-1.png' });
  const titles = await page.locator('.pane-header .title').allInnerTexts();
  out.paneTitles = titles;
  const labels = await page.locator('.pane-header .actions .action-label').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.getAttribute('title')));
  out.headerActionLabels = labels;
  // click help in each view header
  out.help = {};
  for (const name of ['OVERVIEW', 'PROVENANCE', 'ISSUES', 'RUNS', 'EXPERIMENTS', 'ZOTERO']) {
    const header = page.locator('.pane-header', { hasText: new RegExp(`^\\s*${name}`, 'i') }).first();
    if (!(await header.count())) { out.help[name] = 'no header'; continue; }
    await header.hover();
    const btn = header.locator('.action-label[aria-label="Open Documentation for This View"], .action-label[title="Open Documentation for This View"]').first();
    if (!(await btn.count())) { out.help[name] = 'no help button'; continue; }
    await btn.click().catch(() => undefined);
    await sleep(1500);
    const dialog = await page.locator('.monaco-dialog-box, .dialog-shadow').first().innerText().catch(() => '');
    out.help[name] = dialog.replace(/\s+/g, ' ').slice(0, 300) || 'no dialog';
    await page.screenshot({ path: `/tmp/auditB/shot-help-${name}.png` });
    await page.keyboard.press('Escape');
    await sleep(500);
  }
} catch (e) { out.error = String(e).slice(0, 400); }
console.log('DRIVE', JSON.stringify(out, null, 1));
writeFileSync('/tmp/auditB/stop', '1');
await sleep(2000);
child.kill();
await browser.close().catch(() => undefined);
rmSync(tmp, { recursive: true, force: true });
