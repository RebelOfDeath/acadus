import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { listSourceFiles, repoRoot } from './scan';

/**
 * Every vitest configuration and every launcher of VS Code must set ACADUS_FORBID_REAL_ENGINES, so that a
 * probe with settings in the wrong place cannot make a paid model call. This fails when one forgets it.
 */
const VARIABLE = 'ACADUS_FORBID_REAL_ENGINES';

async function filesUnder(root: string, test: (file: string) => boolean): Promise<string[]> {
  return (await listSourceFiles(path.join(repoRoot, root))).filter(test);
}

async function vitestConfigs(): Promise<string[]> {
  const found: string[] = [];
  const isConfig = (file: string) => /\/vitest[^/]*\.config\.[cm]?[jt]s$/.test(file);
  for (const file of await filesUnder('.', isConfig)) found.push(file);
  return found.filter((file) => !file.includes('/spikes/'));
}

/** Files that start VS Code: the test-electron runner, or a spawn of the VS Code binary. */
async function launchers(): Promise<string[]> {
  const files = [
    ...(await filesUnder('scripts', () => true)),
    ...(await filesUnder('packages/extension/test', () => true)),
  ];
  const found: string[] = [];
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    const startsVsCode =
      /\brunTests\(/.test(text) ||
      (/\bspawn\(/.test(text) && /VSCODE_BIN|Visual Studio Code/.test(text));
    if (startsVsCode) found.push(file);
  }
  return found;
}

describe('the real-engine guard variable', () => {
  it('finds the vitest configurations it is meant to check', async () => {
    const names = (await vitestConfigs()).map((file) => path.relative(repoRoot, file));
    expect(names).toEqual(
      expect.arrayContaining([
        'vitest.config.mjs',
        'vitest.tools.config.mjs',
        'packages/core/vitest.config.mjs',
        'packages/core/vitest.agent-integration.config.mjs',
        'packages/extension/vitest.config.mjs',
        'packages/extension/vitest.integration.config.mjs',
        'packages/webview-ui/vitest.config.mjs',
      ]),
    );
  });

  it('every vitest configuration sets it to 1', async () => {
    const missing: string[] = [];
    for (const file of await vitestConfigs()) {
      const text = await readFile(file, 'utf8');
      if (!new RegExp(`${VARIABLE}\\s*:\\s*['"]1['"]`).test(text)) {
        missing.push(path.relative(repoRoot, file));
      }
    }
    expect(missing, `set env: { ${VARIABLE}: '1' } in these vitest configs`).toEqual([]);
  });

  it('finds the launchers it is meant to check', async () => {
    const names = (await launchers()).map((file) => path.relative(repoRoot, file));
    expect(names).toEqual(
      expect.arrayContaining([
        'packages/extension/test/runTest.ts',
        'packages/extension/test/pdf/runPdfTests.mjs',
        'scripts/screenshot-views.mjs',
        'packages/extension/test/screenshots/capture.mjs',
        'packages/extension/test/screenshots/run.mjs',
        'packages/extension/test/screenshots/kb/run.mjs',
        'packages/extension/test/pdf/screenshots.mjs',
      ]),
    );
  });

  it('every launcher of VS Code sets it to 1', async () => {
    const missing: string[] = [];
    for (const file of await launchers()) {
      const text = await readFile(file, 'utf8');
      if (!new RegExp(`${VARIABLE}\\s*:\\s*['"]1['"]`).test(text)) {
        missing.push(path.relative(repoRoot, file));
      }
    }
    expect(missing, `pass ${VARIABLE}: '1' in the environment of these launchers`).toEqual([]);
  });

  it('only the opt-in real-agent test lifts it', async () => {
    const lifters: string[] = [];
    for (const root of ['packages']) {
      for (const file of await filesUnder(root, (f) => /\/test\//.test(f))) {
        if ((await readFile(file, 'utf8')).includes(`delete process.env['${VARIABLE}']`)) {
          lifters.push(path.relative(repoRoot, file));
        }
      }
    }
    expect(lifters).toEqual(['packages/core/test/agents/realEngines.agent-integration.test.ts']);
  });
});
