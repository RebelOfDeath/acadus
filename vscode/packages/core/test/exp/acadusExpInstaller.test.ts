import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CancellationTokenSource, NO_OPERATION } from '../../src/contracts';
import {
  ACADUS_EXP_INSTALL_COMMAND,
  AcadusExpInstallerKey,
  type InstallReport,
} from '../../src/exp';
import { createExpHarness, type ExpHarness } from './support/harness';
import { expRegistrations } from './support/setup';

let h: ExpHarness;
let emptyBin: string;

/** A harness whose PATH is a folder with nothing in it, so only the planted uv can be found. */
async function harnessWithPath(extra = ''): Promise<ExpHarness> {
  emptyBin = await mkdtemp(path.join(os.tmpdir(), 'no-uv-'));
  return createExpHarness({
    registrations: expRegistrations(),
    useFake: false,
    env: { PATH: `${emptyBin}${extra === '' ? '' : path.delimiter + extra}` },
  });
}

async function script(file: string, body: string): Promise<string> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, body);
  await chmod(file, 0o755);
  return file;
}

beforeEach(async () => {
  h = await harnessWithPath();
});
afterEach(async () => {
  await h.dispose();
});
const installer = () => h.workspace.get(AcadusExpInstallerKey);
const homeUv = (body: string) => script(path.join(h.home, '.local', 'bin', 'uv'), body);

describe('finding uv (RUN-22)', () => {
  it('is undefined with no uv anywhere', async () => {
    expect(await installer().findUv()).toBeUndefined();
  });

  it('looks on PATH, then ~/.local/bin, then ~/.cargo/bin', async () => {
    const cargo = await script(path.join(h.home, '.cargo', 'bin', 'uv'), '#!/bin/sh\n');
    expect(await installer().findUv()).toBe(cargo);
    const local = await homeUv('#!/bin/sh\n');
    expect(await installer().findUv()).toBe(local);
    await script(path.join(emptyBin, 'uv'), '#!/bin/sh\n');
    expect(await installer().findUv()).toBe(path.join(emptyBin, 'uv'));
  });

  it('does not take a uv that is not executable', async () => {
    const file = await script(path.join(h.home, '.local', 'bin', 'uv'), '#!/bin/sh\n');
    await chmod(file, 0o644);
    expect(await installer().findUv()).toBeUndefined();
  });
});

describe('uv tool install (RUN-29)', () => {
  it('testInstallRunsUvToolInstallWithTheRepositoryUrl', async () => {
    const uv = await homeUv('#!/bin/sh\necho "uv $@"\necho "Installed 1 executable: acadus-exp"\n');
    const lines: string[] = [];
    const outcome = await installer().runInstall(uv, NO_OPERATION, (line) => void lines.push(line));
    expect(outcome.ok).toBe(true);
    expect(outcome.output).toContain(
      'uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git',
    );
    expect(lines.some((l) => l.includes('Installed 1 executable'))).toBe(true);
    // Installing never touches the runner setting.
    expect(h.platform.settings.updates).toEqual([]);
  });

  it('testAFailedInstallReportsItsOutput', async () => {
    const uv = await homeUv("#!/bin/sh\necho 'error: no network' >&2\nexit 2\n");
    const outcome = await installer().runInstall(uv, NO_OPERATION);
    expect(outcome.ok).toBe(false);
    expect(outcome.exitCode).toBe(2);
    expect(outcome.output).toContain('no network');
    const missing = await installer().runInstall(path.join(h.home, 'no-uv'), NO_OPERATION);
    expect(missing.ok).toBe(false);
    expect(missing.output).toMatch(/^uv could not start: /);
    expect(missing.exitCode).toBe(-1);
  });

  it('testInstallCommandIsTheDocumentedOne', () => {
    expect(ACADUS_EXP_INSTALL_COMMAND).toBe(
      'uv tool install git+https://github.com/JetBrains-Research/acadus-exp.git',
    );
  });

  it('merges standard output and standard error and drops blank lines', async () => {
    const uv = await homeUv("#!/bin/sh\necho '  first  '\necho ''\necho 'second' >&2\n");
    const outcome = await installer().runInstall(uv, NO_OPERATION);
    expect(outcome.output.split('\n').sort()).toEqual(['first', 'second']);
  });

  it('records the argv of uv so no other argument slips in', async () => {
    const log = path.join(h.home, 'argv.log');
    const uv = await homeUv(`#!/bin/sh\nprintf '%s\\n' "$@" > '${log}'\n`);
    await installer().runInstall(uv, NO_OPERATION);
    expect((await readFile(log, 'utf8')).trim().split('\n')).toEqual([
      'tool',
      'install',
      'git+https://github.com/JetBrains-Research/acadus-exp.git',
    ]);
  });

  it('a cancelled install is not ok', async () => {
    const uv = await homeUv('#!/bin/sh\nsleep 30\n');
    const source = new CancellationTokenSource();
    setTimeout(() => source.cancel(), 100);
    const outcome = await installer().runInstall(uv, { ...NO_OPERATION, token: source.token });
    expect(outcome.ok).toBe(false);
  });
});

describe('the install flow (XC-09)', () => {
  it('confirms, shows a cancellable progress with each output line, and says what was found', async () => {
    const uv = await homeUv(
      '#!/bin/sh\necho "line one"\necho "Installed 1 executable: acadus-exp"\n',
    );
    // uv "installs" acadus-exp into ~/.local/bin too.
    await script(path.join(h.home, '.local', 'bin', 'acadus-exp'), '#!/bin/sh\n');
    h.platform.prompts.willConfirm(true).willNotify(undefined);
    const report = await installer().install();
    expect(uv).toBeDefined();
    expect(report.status).toBe('installed');
    const confirm = h.platform.prompts.callsOf('confirm')[0]!.args as {
      message: string;
      detail: string;
      level: string;
    };
    expect(confirm.message).toBe('Install acadus-exp with uv?');
    expect(confirm.detail).toContain(ACADUS_EXP_INSTALL_COMMAND);
    expect(confirm.level).toBe('danger');
    expect(h.platform.prompts.progress[0]!.options).toEqual({
      title: 'Installing acadus-exp',
      cancellable: true,
    });
    expect(h.platform.prompts.progress[0]!.reports[0]).toEqual({
      message: 'uv tool install acadus-exp',
    });
    expect(h.platform.prompts.progress[0]!.reports.map((r) => r.detail)).toContain(
      'Installed 1 executable: acadus-exp',
    );
    const notice = h.platform.prompts.callsOf('notify')[0]!.args as {
      level: string;
      message: string;
      detail: string;
    };
    expect(notice.level).toBe('info');
    expect(notice.message).toBe('acadus-exp installed');
    expect(notice.detail).toBe(`Found at ${path.join(h.home, '.local', 'bin', 'acadus-exp')}.`);
  });

  it('says the install finished but acadus-exp is still not found', async () => {
    await homeUv('#!/bin/sh\nexit 0\n');
    h.platform.prompts.willConfirm(true);
    const report = await installer().install();
    expect(report).toMatchObject({ status: 'installed', found: undefined });
    const notice = h.platform.prompts.callsOf('notify')[0]!.args as { detail: string };
    expect(notice.detail).toBe(
      'The install finished, but the extension still does not find acadus-exp. Set its path in the Acadus settings (acadus.runner.acadusExpExecutable).',
    );
  });

  it('a failed install shows the last eight lines and the command', async () => {
    const body = Array.from({ length: 12 }, (_, i) => `echo "line ${i + 1}"`).join('\n');
    await homeUv(`#!/bin/sh\n${body}\nexit 1\n`);
    h.platform.prompts.willConfirm(true);
    const report = await installer().install();
    expect(report.status).toBe('failed');
    const notice = h.platform.prompts.callsOf('notify')[0]!.args as {
      level: string;
      message: string;
      detail: string;
    };
    expect(notice.level).toBe('error');
    expect(notice.message).toBe('Installing acadus-exp failed');
    expect(notice.detail).toBe(
      `${Array.from({ length: 8 }, (_, i) => `line ${i + 5}`).join('\n')}\nCommand: ${ACADUS_EXP_INSTALL_COMMAND}`,
    );
  });

  it('declining the confirmation runs nothing', async () => {
    const log = path.join(h.home, 'ran');
    await homeUv(`#!/bin/sh\ntouch '${log}'\n`);
    h.platform.prompts.willConfirm(false);
    const report = await installer().install();
    expect(report).toEqual({ status: 'declined' });
    await expect(readFile(log)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(h.platform.prompts.progress).toHaveLength(0);
  });

  it('the confirmation can be skipped when the person already clicked Install', async () => {
    await homeUv('#!/bin/sh\nexit 0\n');
    const report = await installer().install({ confirm: false });
    expect(report.status).toBe('installed');
    expect(h.platform.prompts.callsOf('confirm')).toHaveLength(0);
  });

  it('without uv nothing runs, and the notification offers to copy the command', async () => {
    const copied: string[] = [];
    h.platform.prompts.willNotify('copy-command');
    const report: InstallReport = await installer().install({
      copyCommand: (c) => void copied.push(c),
    });
    expect(report.status).toBe('no-uv');
    if (report.status !== 'no-uv') return;
    expect(await report.notification).toBe('copy-command');
    expect(copied).toEqual([ACADUS_EXP_INSTALL_COMMAND]);
    const notice = h.platform.prompts.callsOf('notify')[0]!.args as {
      level: string;
      message: string;
      detail: string;
      actions: { id: string; label: string }[];
    };
    expect(notice.level).toBe('warning');
    expect(notice.message).toBe('uv was not found');
    expect(notice.detail).toBe(
      `Install uv (https://docs.astral.sh/uv/), then run:\n${ACADUS_EXP_INSTALL_COMMAND}`,
    );
    expect(notice.actions).toEqual([{ id: 'copy-command', label: 'Copy command' }]);
    expect(h.platform.prompts.callsOf('confirm')).toHaveLength(0);
  });

  it('a notification that is dismissed copies nothing', async () => {
    const copied: string[] = [];
    h.platform.prompts.willNotify(undefined);
    const report = await installer().install({ copyCommand: (c) => void copied.push(c) });
    if (report.status === 'no-uv') await report.notification;
    expect(copied).toEqual([]);
  });

  it('never changes a setting', async () => {
    await homeUv('#!/bin/sh\nexit 3\n');
    h.platform.prompts.willConfirm(true);
    await installer().install();
    expect(h.platform.settings.updates).toEqual([]);
  });
});
