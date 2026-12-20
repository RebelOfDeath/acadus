import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runFakeCli, writeFakeCli } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

describe('fake CLI helpers', () => {
  const projects = useTempProjects();

  it('runs a scripted tool and captures stdout, stderr and the exit code', async () => {
    const dir = await projects.create();
    const cli = await writeFakeCli(dir.resolve('bin'), 'tool', {
      stdout: 'out\n',
      stderr: 'err\n',
      exitCode: 3,
    });
    const result = await runFakeCli(cli.path);
    expect(result).toMatchObject({ code: 3, stdout: 'out\n', stderr: 'err\n', timedOut: false });
  });

  it('records arguments, working directory and stdin of every call', async () => {
    const dir = await projects.create(undefined, { hostileName: true });
    const cli = await writeFakeCli(dir.resolve('bin dir'), 'tool');
    await runFakeCli(cli.path, ['status', '--name', 'a b', 'ünï 🧪'], {
      cwd: dir.dir,
      stdin: 'in',
    });
    await runFakeCli(cli.path, ['second']);
    const calls = await cli.invocations();
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({
      args: ['status', '--name', 'a b', 'ünï 🧪'],
      cwd: dir.dir,
      stdin: 'in',
    });
    expect(calls[1]?.args).toEqual(['second']);
  });

  it('reports no invocations before the first call', async () => {
    const dir = await projects.create();
    const cli = await writeFakeCli(dir.dir, 'tool');
    expect(await cli.invocations()).toEqual([]);
  });

  it('lets the body script behaviour per argument', async () => {
    const dir = await projects.create();
    const cli = await writeFakeCli(dir.dir, 'tool', {
      body: `if (args[0] === 'fail') { process.stderr.write('boom'); process.exit(7); }`,
      stdout: 'fine',
    });
    expect(await runFakeCli(cli.path, ['fail'])).toMatchObject({
      code: 7,
      stderr: 'boom',
      stdout: '',
    });
    expect(await runFakeCli(cli.path, ['ok'])).toMatchObject({ code: 0, stdout: 'fine' });
  });

  it('kills a slow tool at the timeout and says so', async () => {
    const dir = await projects.create();
    const cli = await writeFakeCli(dir.dir, 'tool', { delayMs: 10_000, stdout: 'late' });
    const result = await runFakeCli(cli.path, [], { timeoutMs: 300 });
    expect(result.timedOut).toBe(true);
    expect(result.stdout).toBe('');
  });

  it('returns a spawn error for a missing executable instead of throwing', async () => {
    const dir = await projects.create();
    const result = await runFakeCli(path.join(dir.dir, 'missing-tool'));
    expect(result.spawnError?.code).toBe('ENOENT');
    expect(result.code).toBeNull();
  });

  it('passes environment variables through', async () => {
    const dir = await projects.create();
    const cli = await writeFakeCli(dir.dir, 'tool', {
      body: `process.stdout.write(process.env.ACADUS_FAKE ?? 'unset'); process.exit(0);`,
    });
    expect((await runFakeCli(cli.path, [], { env: { ACADUS_FAKE: 'yes' } })).stdout).toBe('yes');
  });

  it('handles a tool that exits without reading its input', async () => {
    const dir = await projects.create();
    const script = path.join(dir.dir, 'quick.mjs');
    await writeFile(script, 'process.exit(0);');
    const result = await runFakeCli(process.execPath, [script], { stdin: 'x'.repeat(5_000_000) });
    expect(result.code).toBe(0);
  });
});
