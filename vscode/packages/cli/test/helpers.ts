import { spawnSync } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fixturePath } from '@acadus/test-fixtures';
import { createTempProject, type TempProject } from '@acadus/core/testing';
import { runCli } from '../src/cli';

export interface CliRun {
  code: number;
  stdout: string;
  stderr: string;
}

export interface Sandbox {
  /** A fresh home folder, so tests never read or write the real `~/.acadus`. */
  home: string;
  dispose(): Promise<void>;
}

export async function makeHome(): Promise<Sandbox> {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'acadus-cli-home-')));
  return { home, dispose: () => rm(home, { recursive: true, force: true }) };
}

export async function tinyProject(): Promise<TempProject> {
  return await createTempProject(fixturePath('tiny-project'));
}

export function hasPython(): boolean {
  return spawnSync('python3', ['--version']).status === 0;
}

/** Run the CLI in this process with its streams captured. */
export async function cli(
  argv: readonly string[],
  options: { cwd: string; home: string; env?: Record<string, string> },
): Promise<CliRun> {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  stdout.on('data', (chunk: Buffer) => out.push(chunk));
  stderr.on('data', (chunk: Buffer) => err.push(chunk));
  const code = await runCli({
    argv,
    cwd: options.cwd,
    env: {
      PATH: process.env['PATH'],
      ACADUS_FORBID_REAL_ENGINES: '1',
      // The built-in runner needs nothing but Python, so the tests do not depend on acadus-exp.
      ACADUS_RUNNER_DEFAULT: 'built-in',
      ...options.env,
    },
    stdin: new PassThrough(),
    stdout,
    stderr,
    interactive: false,
    homeDir: options.home,
  });
  return {
    code,
    stdout: Buffer.concat(out).toString('utf8'),
    stderr: Buffer.concat(err).toString('utf8'),
  };
}
