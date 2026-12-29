// A real VS Code window that a script drives with real keys and clicks (DevTools protocol). It opens a window, so
// never use it on a machine where someone is working: `npm run test:integration:docker` runs it in a container.
// VSCODE_BIN names the editor.
import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';

export const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

export async function until(what, probe, timeoutMs = 30_000) {
  const started = Date.now();
  let last;
  for (;;) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    if (Date.now() - started > timeoutMs)
      throw new Error(`Timed out waiting for ${what}${last ? `: ${last.message}` : ''}`);
    await sleep(100);
  }
}

/**
 * Opens a window on a folder with `files`, gives it to `work`, prints the results of its steps and exits.
 * `shots` is a folder for a screenshot of each step.
 */
export async function inWindow({ title, files, settings = {}, shots }, work) {
  const bin = process.env.VSCODE_BIN;
  if (!bin) throw new Error('VSCODE_BIN names the VS Code to start.');
  const scratch = await mkdtemp(path.join(tmpdir(), 'acadus-window-'));
  const workspace = path.join(scratch, 'ws');
  const userData = path.join(scratch, 'user-data');
  await mkdir(path.join(userData, 'User'), { recursive: true });
  // A project with a manifest: the extension activates when the window loads, also after a reload, which is what
  // gives a restored panel its page.
  await mkdir(path.join(workspace, '.acadus'), { recursive: true });
  await writeFile(path.join(workspace, '.acadus', 'manifest.yaml'), 'version: 1\nproducers: []\n');
  for (const [name, content] of Object.entries(files))
    await writeFile(path.join(workspace, name), content);
  // As large as the screen of the container: beside its source an editor gets half of the window.
  const uiState = { mode: 1, x: 0, y: 0, width: 1600, height: 1000 };
  await mkdir(path.join(userData, 'User', 'globalStorage'));
  await writeFile(
    path.join(userData, 'User', 'globalStorage', 'storage.json'),
    JSON.stringify({ windowsState: { lastActiveWindow: { uiState }, openedWindows: [] } }),
  );
  if (shots) await mkdir(shots, { recursive: true });
  await writeFile(
    path.join(userData, 'User', 'settings.json'),
    JSON.stringify({
      'workbench.startupEditor': 'none',
      'files.autoSave': 'afterDelay',
      'files.autoSaveDelay': 100,
      'chat.disableAIFeatures': true,
      'update.mode': 'none',
      'telemetry.telemetryLevel': 'off',
      'security.workspace.trust.enabled': false,
      'workbench.secondarySideBar.defaultVisibility': 'hidden',
      'acadus.ai.backend': 'none',
      ...settings,
    }),
  );
  const port = await new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
  const child = spawn(
    bin,
    [
      `--extensionDevelopmentPath=${path.resolve(import.meta.dirname, '..', '..')}`,
      `--user-data-dir=${userData}`,
      `--extensions-dir=${path.join(scratch, 'extensions')}`,
      `--remote-debugging-port=${port}`,
      '--disable-extensions',
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
      workspace,
    ],
    { env: { ...process.env, ACADUS_FORBID_REAL_ENGINES: '1' }, stdio: 'ignore' },
  );

  const results = [];
  let browser;
  let page;
  try {
    browser = await until('the window', () => chromium.connectOverCDP(`http://127.0.0.1:${port}`));
    page = await until('the workbench', () => browser.contexts()[0]?.pages()[0]);
    page.setDefaultTimeout(15_000);
    const file = (name) => path.join(workspace, name);
    const text = (name) => readFile(file(name), 'utf8');
    const row = (hasText) =>
      page.locator('.quick-input-list .monaco-list-row', { hasText }).first();
    await work({
      page,
      file,
      text,
      row,
      /** The frame of the one visual editor that is open, once `selector` is in it. */
      frame: (selector) =>
        until(`an editor with ${selector}`, async () => {
          for (const frame of page.frames())
            if (
              (await frame
                .locator(selector)
                .count()
                .catch(() => 0)) > 0
            )
              return frame;
          return undefined;
        }),
      async command(name) {
        await page.locator('.statusbar').click({ position: { x: 600, y: 10 } });
        await page.keyboard.press('F1');
        await page.locator('.quick-input-widget input').waitFor();
        await page.keyboard.type(name);
        await row(name).waitFor();
        await page.keyboard.press('Enter');
        await sleep(500);
      },
      async open(name) {
        await page.keyboard.press(`${mod}+p`);
        await page.keyboard.type(name);
        await row(name).waitFor();
        await page.keyboard.press('Enter');
      },
      /** The file has `words`, and still does a moment later: one key press did not do two things. */
      async shows(name, words) {
        await until(`${words} in ${name}`, async () => (await text(name)).includes(words));
        await sleep(1200);
        assert.ok((await text(name)).includes(words), `${words} stays: ${await text(name)}`);
      },
      async step(name, run) {
        try {
          await run();
          results.push(`ok   ${name}`);
        } catch (error) {
          const lines = error.message.split('\n').slice(0, 6);
          results.push(`FAIL ${name}\n     ${lines.join('\n     ')}`);
        }
        if (shots) {
          const shot = `${String(results.length).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`;
          await page.screenshot({ path: path.join(shots, shot) });
        }
      },
    });
  } catch (error) {
    results.push(`FAIL the run\n     ${error.message}`);
  } finally {
    console.log(
      execSync(
        `find "${userData}/logs" -iname '*acadus*.log' -exec sh -c 'echo "== $1"; tail -40 "$1"' _ {} \\; || true`,
      ).toString(),
    );
    await browser?.close().catch(() => undefined);
    child.kill('SIGKILL');
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  console.log(`\n=== ${title}\n${results.join('\n')}`);
  process.exit(results.some((line) => line.startsWith('FAIL')) ? 1 : 0);
}
