import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CancellationTokenSource, operation } from '../../src/contracts';
import { LaTeXCompilationService, compileSucceeded } from '../../src/latex';
import { FileDocuments, NodeEnvironment, NodeFileSystem, NodeProcessRunner } from '../../src/node';
import { createTestWorkspace, sourceResources } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

const projects = useTempProjects();
const posix = process.platform !== 'win32';

/** A real process tree: a fake `latexmk` that starts a child and waits for it. */
async function fakeLatexmk(dir: string, body: string): Promise<void> {
  const bin = path.join(dir, 'bin');
  await mkdir(bin, { recursive: true });
  const script = path.join(bin, 'latexmk');
  await writeFile(
    script,
    `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Latexmk fake 1.0"; exit 0; fi\n${body}\n`,
  );
  await chmod(script, 0o755);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(check: () => Promise<boolean>, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('timed out waiting');
}

async function realSetup() {
  const project = await projects.create(undefined, {
    files: { 'paper/main.tex': '\\documentclass{article}\n' },
  });
  await fakeLatexmk(project.dir, 'sleep 60 &\necho $! > "$PWD/child.pid"\nwait');
  const env = new NodeEnvironment({
    env: { PATH: `${path.join(project.dir, 'bin')}:/usr/bin:/bin` },
    homeDir: project.dir,
  });
  const fs = new NodeFileSystem();
  const { workspace } = createTestWorkspace({
    root: project.dir,
    platform: {
      fs,
      documents: new FileDocuments(fs),
      process: new NodeProcessRunner(env),
      env,
      resources: sourceResources(),
    },
  });
  return { project, service: new LaTeXCompilationService(workspace), workspace };
}

describe.skipIf(!posix)('compile cancellation stops latexmk and its children (FIXED)', () => {
  it('cancelling kills the whole process tree', async () => {
    const { project, service } = await realSetup();
    const source = new CancellationTokenSource();
    const running = service.compileFile(
      'main.tex',
      path.join(project.dir, 'paper'),
      operation({ token: source.token }),
    );
    const pidFile = path.join(project.dir, 'paper', 'child.pid');
    await waitFor(async () => (await readFile(pidFile, 'utf8').catch(() => '')).trim().length > 0);
    const child = Number.parseInt((await readFile(pidFile, 'utf8')).trim(), 10);
    expect(alive(child)).toBe(true);

    source.cancel();
    const result = await running;
    expect(result.cancelled).toBe(true);
    expect(compileSucceeded(result)).toBe(false);
    await waitFor(async () => !alive(child));
  }, 20_000);

  it('a time limit also ends the tree and is reported as a timeout', async () => {
    const { project, workspace, service } = await realSetup();
    await workspace.platform.settings.update('acadus.execution.timeoutSeconds', 1, 'user');
    const result = await service.compileFile(
      'main.tex',
      path.join(project.dir, 'paper'),
      operation({}),
    );
    expect(result.timedOut).toBe(true);
    const pidFile = path.join(project.dir, 'paper', 'child.pid');
    const child = Number.parseInt((await readFile(pidFile, 'utf8')).trim(), 10);
    await waitFor(async () => !alive(child));
  }, 20_000);
});
