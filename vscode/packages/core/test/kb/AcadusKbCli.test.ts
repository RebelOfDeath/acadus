import { chmod, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CancellationTokenSource,
  NodeEnvironment,
  NodeProcessRunner,
  type ProcessResult,
} from '../../src';
import {
  KB_MIN_VERSION,
  KB_MIN_VERSION_SERVER,
  AcadusKbResult,
  isVersionAtLeast,
  kbArgv,
  kbHasCommand,
  kbHelpMentions,
  kbVersion,
  lastJsonLine,
  parseKbResult,
  resolveKbExecutable,
  runKb,
} from '../../src/kb';
import { FakeAcadusKb, writeFakeCli } from '../../src/testing';
import { tempDir } from './support';

function output(partial: Partial<ProcessResult>): ProcessResult {
  return {
    exitCode: 0,
    signal: null,
    stdout: '',
    stderr: '',
    stdoutTruncated: false,
    stderrTruncated: false,
    timedOut: false,
    cancelled: false,
    durationMs: 1,
    ...partial,
  };
}

const runner = new NodeProcessRunner(new NodeEnvironment());

/** Kotlin: `AcadusKbCliTest`. */
describe('AcadusKbCli', () => {
  it('names the knowledge base of every command and asks for JSON', () => {
    // --kb must be explicit: acadus-kb only walks up from its cwd, never down into literature/.
    expect(
      kbArgv({
        executable: '/opt/acadus-kb',
        kbRoot: '/work/literature',
        args: ['sync', '--plan'],
      }),
    ).toEqual(['/opt/acadus-kb', '--kb', '/work/literature', '-q', 'sync', '--plan']);
  });

  it('leaves --kb out for init', () => {
    expect(kbArgv({ executable: 'acadus-kb', args: ['init', '/x', '--name', 'p'] })).toEqual([
      'acadus-kb',
      '-q',
      'init',
      '/x',
      '--name',
      'p',
    ]);
  });

  it('reads the final JSON line as the result', () => {
    const res = parseKbResult(
      output({ stdout: 'progress\n{"status": "success", "plan": {"intake": 2}}\n' }),
    );
    expect(res.ok).toBe(true);
    expect(res.status).toBe('success');
  });

  it('reports the reason of a failure', () => {
    const res = parseKbResult(
      output({
        exitCode: 1,
        stdout: '{"status": "failure", "reason": "another acadus-kb writer holds the lock"}\n',
      }),
    );
    expect(res.ok).toBe(false);
    expect(res.failureMessage()).toBe('another acadus-kb writer holds the lock');
  });

  it('prefers the error field over the reason', () => {
    const res = parseKbResult(
      output({ exitCode: 1, stdout: '{"status": "failure", "error": "E", "reason": "R"}' }),
    );
    expect(res.failureMessage()).toBe('E');
  });

  it('falls back to the last line of stderr when there is no JSON', () => {
    const res = parseKbResult(
      output({ exitCode: 1, stderr: 'Traceback\nModuleNotFoundError: mcp\n\n' }),
    );
    expect(res.json).toBeUndefined();
    expect(res.failureMessage()).toBe('ModuleNotFoundError: mcp');
  });

  it('says what happened when there is neither JSON nor stderr', () => {
    expect(parseKbResult(output({ exitCode: 3 })).failureMessage()).toBe('exit code 3');
    expect(parseKbResult(output({ exitCode: null, timedOut: true })).failureMessage()).toBe(
      'the command timed out',
    );
    expect(
      parseKbResult(
        output({ exitCode: null, startError: { code: 'ENOENT', message: 'spawn x ENOENT' } }),
      ).failureMessage(),
    ).toBe('spawn x ENOENT');
    expect(parseKbResult(output({ exitCode: null, cancelled: true })).failureMessage()).toBe(
      'the command was cancelled',
    );
  });

  it('counts a status of failure as not ok even with exit code 0, and a timeout as not ok', () => {
    expect(parseKbResult(output({ stdout: '{"status":"failure"}' })).ok).toBe(false);
    expect(parseKbResult(output({ timedOut: true, stdout: '{"status":"success"}' })).ok).toBe(
      false,
    );
    expect(parseKbResult(output({ exitCode: 1, stdout: '{"status":"partial"}' })).ok).toBe(false);
    expect(parseKbResult(output({ stdout: 'not json\n' })).ok).toBe(true);
  });

  it('reads only a last line that is a JSON object', () => {
    expect(lastJsonLine('{"a": 1}\n\n  \n')).toEqual({ a: 1 });
    expect(lastJsonLine('{"a": 1}\nfinished')).toBeUndefined();
    expect(lastJsonLine('[1, 2]')).toBeUndefined();
    expect(lastJsonLine('{broken')).toBeUndefined();
    expect(lastJsonLine('')).toBeUndefined();
    expect(lastJsonLine('{"a": 1}\r\n')).toEqual({ a: 1 });
  });

  it('reads a status that is not a string as its text', () => {
    const res = new AcadusKbResult(0, { status: 5, error: null }, '', '');
    expect(res.status).toBe('5');
    expect(res.string('error')).toBeUndefined();
  });

  it('compares versions numerically', () => {
    expect(isVersionAtLeast('1.1.0', '1.1.0')).toBe(true);
    expect(isVersionAtLeast('1.10.0', '1.9.2')).toBe(true);
    expect(isVersionAtLeast('2.0', '1.1.0')).toBe(true);
    expect(isVersionAtLeast('1.0.0', '1.1.0')).toBe(false);
    expect(isVersionAtLeast('1.1.0rc1', '1.2')).toBe(false);
    expect(isVersionAtLeast('2.1.0', '2.0.0')).toBe(true);
    expect(isVersionAtLeast('x', '1.1.0')).toBe(false);
  });

  it('asks one minimum for folders and another for servers', () => {
    expect(KB_MIN_VERSION).toBe('1.1.0');
    expect(KB_MIN_VERSION_SERVER).toBe('2.0.0');
  });

  it('takes the version from the executable and resolves it', async () => {
    const dir = await tempDir('kb-cli-');
    const fake = await FakeAcadusKb.create(dir, { version: '1.2.3' });
    expect(await kbVersion(runner, fake.executable)).toBe('1.2.3');
    const env = new NodeEnvironment({ homeDir: dir });
    expect(await resolveKbExecutable(runner, env, fake.executable)).toBe(fake.executable);
    expect(await resolveKbExecutable(runner, env, path.join(dir, 'missing'))).toBeUndefined();
  });

  it('finds a bare name in the uv tool folder under the home directory', async () => {
    const home = await tempDir('kb-home-');
    const fake = await FakeAcadusKb.create(path.join(home, '.local', 'bin'));
    const env = new NodeEnvironment({ homeDir: home, env: { PATH: '/nonexistent' } });
    const isolated = new NodeProcessRunner(env);
    const found = await resolveKbExecutable(isolated, env, 'acadus-kb');
    expect(found && path.dirname(found)).toBe(path.join(home, '.local', 'bin'));
    expect(await resolveKbExecutable(isolated, env, '  ')).toBe(found);
    expect(await resolveKbExecutable(isolated, env, 'other-name')).toBeUndefined();
    expect(fake.executable).toContain('.local');
  });

  it('has no version for a program that does not run or answers nothing', async () => {
    const dir = await tempDir('kb-cli-');
    expect(await kbVersion(runner, path.join(dir, 'missing'))).toBeUndefined();
    const failing = await writeFakeCli(dir, 'failing', {
      exitCode: 1,
      stdout: 'acadus-kb 9.9.9\n',
    });
    expect(await kbVersion(runner, failing.path)).toBeUndefined();
    const silent = await writeFakeCli(dir, 'silent', { stdout: '\n' });
    expect(await kbVersion(runner, silent.path)).toBeUndefined();
    const bare = await writeFakeCli(dir, 'bare', { stdout: '3.4.5\n' });
    expect(await kbVersion(runner, bare.path)).toBe('3.4.5');
  });

  it('runs the CLI through a prefix and passes tokens in the environment only', async () => {
    const dir = await tempDir('kb-cli-');
    const fake = await FakeAcadusKb.create(dir, { version: '2.0.0' });
    const via = await fake.via();
    const secret = 'acadus_pat_secret_value';

    const res = await runKb(runner, {
      executable: 'acadus-kb',
      kbRoot: '/kb',
      args: ['kind', 'show'],
      prefix: [via],
      env: { ACADUS_PAT_KB_EXAMPLE_ORG: secret },
      timeoutMs: 20_000,
    });

    expect(res.ok).toBe(true);
    expect((await fake.viaCalls()).at(-1)).toBe('acadus-kb --kb /kb -q kind show');
    expect((await fake.calls()).at(-1)).toEqual(['--kb', '/kb', '-q', 'kind', 'show']);
    expect(JSON.stringify(await fake.calls())).not.toContain(secret);
    expect((await fake.environments()).at(-1)).toEqual({ ACADUS_PAT_KB_EXAMPLE_ORG: secret });
  });

  it('adds no environment when none is given', async () => {
    const dir = await tempDir('kb-cli-');
    const fake = await FakeAcadusKb.create(dir);
    await runKb(runner, {
      executable: fake.executable,
      kbRoot: '/w',
      args: ['kind', 'show'],
      timeoutMs: 20_000,
    });
    expect((await fake.environments()).at(-1)).toEqual({});
  });

  it('probes a command by asking for its help', async () => {
    const dir = await tempDir('kb-cli-');
    const without = await FakeAcadusKb.create(dir, { version: '2.0.0' });
    expect(await kbHasCommand(runner, without.executable, 'contribute')).toBe(false);
    expect(await kbHasCommand(runner, without.executable, 'pull')).toBe(true);
    const withIt = await FakeAcadusKb.create(path.join(dir, 'b'), {
      version: '2.0.0',
      contribute: true,
    });
    expect(await kbHasCommand(runner, withIt.executable, 'contribute')).toBe(true);
    expect(await kbHasCommand(runner, path.join(dir, 'missing'), 'pull')).toBe(false);
  });

  it('probes an option by reading a help text', async () => {
    const dir = await tempDir('kb-cli-');
    const plain = await FakeAcadusKb.create(dir);
    const readOnly = await FakeAcadusKb.create(path.join(dir, 'ro'), { readOnlyMcp: true });
    expect(await kbHelpMentions(runner, plain.executable, ['serve'], '--read-only')).toBe(false);
    expect(await kbHelpMentions(runner, readOnly.executable, ['serve'], '--read-only')).toBe(true);
  });

  it('never rejects: a missing program, a timeout and a cancel are results', async () => {
    const dir = await tempDir('kb-cli-');
    const missing = await runKb(runner, {
      executable: path.join(dir, 'nope'),
      args: ['x'],
      timeoutMs: 5000,
    });
    expect(missing.ok).toBe(false);
    expect(missing.failureMessage()).toContain('ENOENT');

    const slow = await writeFakeCli(dir, 'slow', { delayMs: 5000 });
    const timedOut = await runKb(runner, { executable: slow.path, args: ['x'], timeoutMs: 200 });
    expect(timedOut.timedOut).toBe(true);
    expect(timedOut.failureMessage()).toBe('the command timed out');

    const source = new CancellationTokenSource();
    setTimeout(() => source.cancel(), 100);
    const cancelled = await runKb(runner, {
      executable: slow.path,
      args: ['x'],
      timeoutMs: 20_000,
      token: source.token,
    });
    expect(cancelled.ok).toBe(false);
    expect(cancelled.cancelled).toBe(true);
  });

  it('works when the executable path has spaces and non-ASCII characters', async () => {
    const dir = path.join(await tempDir('kb-cli-'), 'acadus tëst 项目 🧪');
    await mkdir(dir, { recursive: true });
    const fake = await FakeAcadusKb.create(dir, { version: '2.1.0' });
    expect(await kbVersion(runner, fake.executable)).toBe('2.1.0');
    const res = await runKb(runner, {
      executable: fake.executable,
      kbRoot: path.join(dir, 'kb ü'),
      args: ['kind', 'show'],
      timeoutMs: 20_000,
    });
    expect(res.ok).toBe(true);
    expect((await fake.calls()).at(-1)?.[1]).toBe(path.join(dir, 'kb ü'));
  });

  it('ignores a file that is not executable', async () => {
    if (process.platform === 'win32') return;
    const dir = await tempDir('kb-cli-');
    const file = path.join(dir, 'acadus-kb');
    await writeFile(file, '#!/bin/sh\n');
    await chmod(file, 0o644);
    const env = new NodeEnvironment({ homeDir: dir, env: { PATH: dir } });
    const isolated = new NodeProcessRunner(env);
    expect(await resolveKbExecutable(isolated, env, 'acadus-kb')).toBeUndefined();
    expect(await resolveKbExecutable(isolated, env, file)).toBeUndefined();
  });
});
