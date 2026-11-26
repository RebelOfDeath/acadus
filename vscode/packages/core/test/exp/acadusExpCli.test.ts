import { chmod, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ACADUS_EXP_INSTALL_COMMAND,
  AcadusExpKey,
  describeFound,
  ExpResult,
  expArgv,
  registerExpServices,
} from '../../src/exp';
import { createTestWorkspace, FakeProcessRunner } from '../../src/testing';
import { createExpHarness, pathWithoutAcadusExp, type ExpHarness } from './support/harness';

let h: ExpHarness;
beforeEach(async () => {
  h = await createExpHarness({ registrations: [registerExpServices] });
});
afterEach(async () => {
  await h.dispose();
});
const cli = () => h.workspace.get(AcadusExpKey);

async function executable(file: string, body = '#!/bin/sh\nexit 0\n'): Promise<string> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, body);
  await chmod(file, 0o755);
  return file;
}

describe('acadus-exp command contract (RUN-21)', () => {
  it('builds `acadus-exp -q --project <root> <args>`', () => {
    expect(expArgv('/x/acadus-exp', '/p', ['run', 'train', '--detach'])).toEqual([
      '/x/acadus-exp',
      '-q',
      '--project',
      '/p',
      'run',
      'train',
      '--detach',
    ]);
    expect(expArgv('x', undefined, ['status'])).toEqual(['x', '-q', 'status']);
  });

  it('runs in the project root with the project named explicitly and the answer parsed', async () => {
    const result = await cli().run(h.fake.executable, ['targets', 'list']);
    expect(result.ok).toBe(true);
    expect(result.status).toBe('success');
    const call = (await h.fake.callsTo('targets'))[0]!;
    expect(call).toEqual(['-q', '--project', h.project.dir, 'targets', 'list']);
  });

  it('testNonZeroExitWithAFailureLineIsReportedWithItsReason', async () => {
    await h.fake.mode('exit1-with-line');
    const result = await cli().run(h.fake.executable, ['status']);
    expect(result.ok).toBe(false);
    expect(result.code).toBe('no-manifest');
    expect(result.failureMessage()).toBe('the project has no manifest');
    expect(result.exitCode).toBe(1);
  });

  it('testMalformedJsonIsAFailureAndNotACrash', async () => {
    await h.fake.mode('malformed');
    const result = await cli().run(h.fake.executable, ['status']);
    expect(result.ok).toBe(false);
    expect(result.json).toBeNull();
    expect(result.failureMessage()).toBe('acadus-exp printed no JSON line');
  });

  it('testAnExecutableThatPrintsNothingIsAFailure', async () => {
    await h.fake.mode('no-output');
    const result = await cli().run(h.fake.executable, ['status']);
    expect(result.ok).toBe(false);
    expect(result.failureMessage()).toBe('acadus-exp printed no JSON line');
  });

  it('a path that does not exist says the process could not start', async () => {
    const result = await cli().run(path.join(h.fake.dir, 'nowhere', 'acadus-exp'), ['status']);
    expect(result.ok).toBe(false);
    expect(result.startError).toMatch(/^acadus-exp could not start: /);
    expect(result.failureMessage()).toMatch(/^acadus-exp could not start: /);
    expect(result.exitCode).toBe(-1);
  });

  it('a command that takes too long times out with its own message', async () => {
    const slow = await executable(path.join(h.fake.dir, 'slow'), '#!/bin/sh\nsleep 5\n');
    const result = await cli().run(slow, ['status'], { timeoutMs: 150 });
    expect(result.timedOut).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.failureMessage()).toBe('acadus-exp did not answer in time');
  });

  it('a success line with exit 0 and a failure status is not ok, and the reason is the message', () => {
    const json = { status: 'failure', reason: 'X', code: 'unknown-target' };
    const result = new ExpResult(0, json, '', '');
    expect(result.ok).toBe(false);
    expect(result.failureMessage()).toBe('X');
    expect(result.code).toBe('unknown-target');
  });

  it('orders the failure messages: reason, error, last stderr line, exit code', () => {
    expect(new ExpResult(1, { error: 'E' }, '', 'out\nlast stderr\n').failureMessage()).toBe('E');
    // The text is trimmed first, as Kotlin's `stderr.trim().lines()` does.
    expect(
      new ExpResult(1, { other: 1 }, '', 'first\n\nlast stderr line  \n\n').failureMessage(),
    ).toBe('last stderr line');
    expect(new ExpResult(7, null, '', '   \n').failureMessage()).toBe(
      'acadus-exp exited with code 7',
    );
    expect(new ExpResult(0, null, '', '').failureMessage()).toBe('acadus-exp printed no JSON line');
  });

  it('a signal that ended the process reads as 128 plus the signal number', async () => {
    const killed = await executable(path.join(h.fake.dir, 'killed'), '#!/bin/sh\nkill -9 $$\n');
    const result = await cli().run(killed, ['status']);
    expect(result.exitCode).toBe(137);
    expect(result.ok).toBe(false);
  });

  it('works in a project folder with spaces and non-ASCII letters', async () => {
    const hostile = await createExpHarness({
      registrations: [registerExpServices],
      hostileName: true,
    });
    try {
      const result = await hostile.workspace
        .get(AcadusExpKey)
        .run(hostile.fake.executable, ['targets', 'list']);
      expect(result.ok).toBe(true);
      expect((await hostile.fake.callsTo('targets'))[0]![2]).toBe(hostile.project.dir);
    } finally {
      await hostile.dispose();
    }
  });
});

describe('acadus-exp version', () => {
  it('prints the text after the name', async () => {
    expect(await cli().version(h.fake.executable)).toBe('0.1.0.dev0');
  });

  it('is undefined when the executable does not run or exits non-zero', async () => {
    expect(await cli().version(path.join(h.fake.dir, 'gone'))).toBeUndefined();
    const failing = await executable(
      path.join(h.fake.dir, 'failing'),
      '#!/bin/sh\necho oops >&2\nexit 2\n',
    );
    expect(await cli().version(failing)).toBeUndefined();
  });

  it('is undefined for an empty answer and keeps a version without the name prefix', async () => {
    const empty = await executable(path.join(h.fake.dir, 'empty'), '#!/bin/sh\necho acadus-exp\n');
    expect(await cli().version(empty)).toBeUndefined();
    const bare = await executable(path.join(h.fake.dir, 'bare'), '#!/bin/sh\necho 1.2.3\n');
    expect(await cli().version(bare)).toBe('1.2.3');
  });
});

describe('acadus-exp executable detection (RUN-22, DSK-46)', () => {
  it('testAConfiguredExecutableIsFoundAndNeverReplacedByAnother', async () => {
    expect(await cli().resolve()).toEqual({ path: h.fake.executable, source: 'configured' });

    await h.platform.settings.update(
      'acadus.runner.acadusExpExecutable',
      path.join(h.fake.dir, 'no-such-acadus-exp'),
      'user',
    );
    await h.platform.settings.update('acadus.runner.acadusExpExecutable', undefined, 'user');
    await h.platform.settings.update(
      'acadus.runner.acadusExpExecutable',
      path.join(h.fake.dir, 'no-such-acadus-exp'),
      'workspace',
    );
    // The setting wins over `~/.local/bin` and a project venv that do hold one.
    await executable(path.join(h.home, '.local', 'bin', 'acadus-exp'));
    await executable(path.join(h.project.dir, '.venv', 'bin', 'acadus-exp'));
    expect(await cli().resolve()).toBeUndefined();
  });

  it('testDetectListsEverythingItFindsWithItsSource', async () => {
    const venv = await executable(path.join(h.project.dir, '.venv', 'bin', 'acadus-exp'));
    const plainVenv = await executable(path.join(h.project.dir, 'venv', 'bin', 'acadus-exp'));
    const uvTool = await executable(path.join(h.home, '.local', 'bin', 'acadus-exp'));
    const found = await cli().detect(h.fake.executable);
    expect(found).toEqual([
      { path: h.fake.executable, source: 'configured' },
      { path: uvTool, source: 'uv tool' },
      { path: venv, source: 'project venv' },
      { path: plainVenv, source: 'project venv' },
    ]);
    expect(describeFound(found[0]!)).toBe(`${h.fake.executable} (configured)`);
    // A name that is on no path gives nothing for `configured`.
    const none = await cli().detect('definitely-not-installed-acadus-exp');
    expect(none.some((f) => f.source === 'configured')).toBe(false);
  });

  it('a bare configured name is looked up on PATH only', async () => {
    const bin = path.join(h.fake.dir, 'bin');
    await executable(path.join(bin, 'my-exp'));
    const withPath = await createExpHarness({
      registrations: [registerExpServices],
      env: { PATH: `${bin}${path.delimiter}${pathWithoutAcadusExp()}` },
    });
    try {
      const found = await withPath.workspace.get(AcadusExpKey).detect('my-exp');
      expect(found).toEqual([{ path: path.join(bin, 'my-exp'), source: 'configured' }]);
    } finally {
      await withPath.dispose();
    }
  });

  it('lists a file found two ways once, as PATH first (acceptance: both in .venv/bin and on PATH)', async () => {
    const project = await createExpHarness({
      registrations: [registerExpServices],
      useFake: false,
    });
    const venv = await executable(path.join(project.project.dir, '.venv', 'bin', 'acadus-exp'));
    const onPath = await createExpHarness({
      registrations: [registerExpServices],
      useFake: false,
      env: { PATH: `${path.dirname(venv)}${path.delimiter}${pathWithoutAcadusExp()}` },
    });
    try {
      // The PATH of this workspace holds the venv folder of the other project; give this one the same folder as its venv.
      await executable(path.join(onPath.project.dir, '.venv', 'bin', 'acadus-exp'));
      const found = await onPath.workspace.get(AcadusExpKey).detect('');
      expect(found.map((f) => f.source)).toEqual(['PATH', 'project venv']);
      expect(found[0]!.path).toBe(venv);
    } finally {
      await onPath.dispose();
      await project.dispose();
    }
    // The same path through the setting and a venv is listed once, as configured.
    const direct = await cli().detect(h.fake.executable);
    expect(direct.filter((f) => f.path === h.fake.executable)).toHaveLength(1);
  });

  it('does not take a file that is not executable, or a folder', async () => {
    await mkdir(path.join(h.project.dir, '.venv', 'bin', 'acadus-exp'), { recursive: true });
    const notExecutable = path.join(h.project.dir, 'venv', 'bin', 'acadus-exp');
    await mkdir(path.dirname(notExecutable), { recursive: true });
    await writeFile(notExecutable, '#!/bin/sh\n');
    await chmod(notExecutable, 0o644);
    const found = await cli().detect('');
    expect(found.filter((f) => f.source === 'project venv')).toEqual([]);
  });

  it('a relative configured path with a separator is taken from the project root', async () => {
    const rel = await executable(path.join(h.project.dir, 'tools', 'acadus-exp'));
    const found = await cli().detect('tools/acadus-exp');
    expect(found).toEqual([{ path: rel, source: 'configured' }]);
  });

  it('knows the documented install command', () => {
    expect(ACADUS_EXP_INSTALL_COMMAND).toBe(
      'uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git',
    );
  });
});

describe('acadus-exp detection on Windows (RUN-22, a deliberate extension of the Kotlin code)', () => {
  /** A workspace on a pretend Windows machine whose `findExecutable` knows only the files in `existing`. */
  function windowsWorkspace(existing: Set<string>) {
    const asked: string[] = [];
    const process = new FakeProcessRunner();
    process.findExecutable = (name: string) => {
      asked.push(name);
      return Promise.resolve(existing.has(name) ? `${name}.exe` : undefined);
    };
    const { workspace } = createTestWorkspace({
      root: '/proj',
      platform: { process },
      env: { platform: 'win32', homeDir: '/home/me' },
      registrations: [registerExpServices],
    });
    return { cli: workspace.get(AcadusExpKey), asked };
  }

  it('looks in Scripts of a virtual environment and in %USERPROFILE%\\.local\\bin, and keeps bin as well', async () => {
    const { cli, asked } = windowsWorkspace(
      new Set([
        '/proj/.venv/Scripts/acadus-exp',
        '/home/me/.local/bin/acadus-exp',
        '/proj/venv/bin/acadus-exp',
      ]),
    );
    const found = await cli.detect('');
    expect(found).toEqual([
      { path: '/home/me/.local/bin/acadus-exp.exe', source: 'uv tool' },
      { path: '/proj/.venv/Scripts/acadus-exp.exe', source: 'project venv' },
      { path: '/proj/venv/bin/acadus-exp.exe', source: 'project venv' },
    ]);
    expect(asked).toContain('/proj/venv/Scripts/acadus-exp');
    expect(asked).toContain('/proj/.venv/bin/acadus-exp');
  });

  it('does not look in Scripts on other platforms', async () => {
    const asked: string[] = [];
    const process = new FakeProcessRunner();
    process.findExecutable = (name: string) => {
      asked.push(name);
      return Promise.resolve(undefined);
    };
    const { workspace } = createTestWorkspace({
      root: '/proj',
      platform: { process },
      registrations: [registerExpServices],
    });
    await workspace.get(AcadusExpKey).detect('');
    expect(asked.some((name) => name.includes('Scripts'))).toBe(false);
  });

  it('a configured path with a backslash is a path on Windows and a bare name elsewhere', async () => {
    const { cli, asked } = windowsWorkspace(new Set(['tools\\acadus-exp']));
    const found = await cli.detect('tools\\acadus-exp');
    expect(found[0]).toEqual({ path: 'tools\\acadus-exp.exe', source: 'configured' });
    expect(asked[0]).toBe('tools\\acadus-exp');
  });
});
