import { describe, expect, it } from 'vitest';
import { CancellationTokenSource, processSucceeded } from '../../src/contracts';
import { FakeProcessRunner, matchesArgv } from '../../src/testing';

describe('matchesArgv', () => {
  it('matches exact strings, regular expressions and * for one argument', () => {
    expect(matchesArgv(['git', 'status'], ['git', 'status'])).toBe(true);
    expect(matchesArgv(['git', 'status'], ['git', 'log'])).toBe(false);
    expect(matchesArgv(['git', /^rev-/], ['git', 'rev-parse'])).toBe(true);
    expect(matchesArgv(['git', '*'], ['git', 'anything'])).toBe(true);
    expect(matchesArgv(['git', '*'], ['git'])).toBe(false);
    expect(matchesArgv(['git', '*'], ['git', 'a', 'b'])).toBe(false);
  });

  it('accepts any further arguments after a trailing **', () => {
    expect(matchesArgv(['acadus-exp', '-q', '**'], ['acadus-exp', '-q', 'run', '--detach'])).toBe(
      true,
    );
    expect(matchesArgv(['acadus-exp', '-q', '**'], ['acadus-exp', '-q'])).toBe(true);
    expect(matchesArgv(['acadus-exp', '-q', '**'], ['acadus-exp'])).toBe(false);
  });

  it('matches the program by path or by base name, ignoring .exe and .cmd', () => {
    expect(matchesArgv(['latexmk', '-pdf'], ['/usr/local/bin/latexmk', '-pdf'])).toBe(true);
    expect(matchesArgv(['latexmk', '-pdf'], ['C:\\tools\\latexmk.cmd', '-pdf'])).toBe(true);
    expect(matchesArgv(['latexmk'], ['/opt/other/latexmk-extra'])).toBe(false);
    expect(matchesArgv(['/exact/path'], ['/exact/path'])).toBe(true);
  });

  it('matches unicode arguments', () => {
    expect(matchesArgv(['tool', 'ü 项目'], ['tool', 'ü 项目'])).toBe(true);
  });
});

describe('FakeProcessRunner', () => {
  it('answers a matching call with the scripted result and records the call', async () => {
    const runner = new FakeProcessRunner().when(['git', 'rev-parse', 'HEAD'], {
      stdout: 'abc123\n',
    });
    const r = await runner.run({ argv: ['git', 'rev-parse', 'HEAD'], cwd: '/p' });
    expect(r).toMatchObject({ exitCode: 0, stdout: 'abc123\n', timedOut: false, cancelled: false });
    expect(processSucceeded(r)).toBe(true);
    expect(runner.calls).toHaveLength(1);
    expect(runner.calls[0]?.cwd).toBe('/p');
    expect(runner.callsTo('git')).toHaveLength(1);
  });

  it('uses the first matching rule and honours times', async () => {
    const runner = new FakeProcessRunner()
      .when(['tool'], { stdout: 'first' }, { times: 1 })
      .when(['tool'], { stdout: 'second' });
    expect((await runner.run({ argv: ['tool'] })).stdout).toBe('first');
    expect((await runner.run({ argv: ['tool'] })).stdout).toBe('second');
    expect((await runner.run({ argv: ['tool'] })).stdout).toBe('second');
  });

  it('lets a responder compute the answer from the spec and the call number', async () => {
    const runner = new FakeProcessRunner().when(['tool', '**'], (spec, n) => ({
      stdout: `${spec.argv.slice(1).join(',')}#${n}`,
      exitCode: spec.argv.includes('fail') ? 1 : 0,
    }));
    expect((await runner.run({ argv: ['tool', 'a', 'b'] })).stdout).toBe('a,b#1');
    const failing = await runner.run({ argv: ['tool', 'fail'] });
    expect(failing.exitCode).toBe(1);
    expect(failing.stdout).toBe('fail#2');
  });

  it('matches with a predicate over the spec, for example the working directory', async () => {
    const runner = new FakeProcessRunner().when((spec) => spec.cwd === '/special', {
      stdout: 'special',
    });
    expect((await runner.run({ argv: ['x'], cwd: '/special' })).stdout).toBe('special');
    expect((await runner.run({ argv: ['x'], cwd: '/other' })).startError?.code).toBe('ENOENT');
  });

  it('fails an unmatched call like a missing program, or throws when strict', async () => {
    const runner = new FakeProcessRunner();
    const r = await runner.run({ argv: ['nothing'] });
    expect(r.startError?.code).toBe('ENOENT');
    expect(r.exitCode).toBeNull();
    await expect(new FakeProcessRunner().strict().run({ argv: ['nothing'] })).rejects.toThrow(
      'nothing',
    );
  });

  it('reports a scripted start error', async () => {
    const runner = new FakeProcessRunner().when(['tool'], {
      startError: { code: 'EACCES', message: 'no' },
    });
    expect((await runner.run({ argv: ['tool'] })).startError).toEqual({
      code: 'EACCES',
      message: 'no',
    });
  });

  it('feeds the line callbacks without line endings, CRLF included', async () => {
    const runner = new FakeProcessRunner().when(['tool'], {
      stdout: 'a\r\nb\n\nc',
      stderr: 'e1\r\n',
    });
    const out: string[] = [];
    const err: string[] = [];
    await runner.run({
      argv: ['tool'],
      onStdoutLine: (l) => out.push(l),
      onStderrLine: (l) => err.push(l),
    });
    expect(out).toEqual(['a', 'b', '', 'c']);
    expect(err).toEqual(['e1']);
  });

  it('ends a hanging process on timeout, as timed out', async () => {
    const runner = new FakeProcessRunner().when(['slow'], { hang: true });
    const r = await runner.run({ argv: ['slow'], timeoutMs: 30 });
    expect(r).toMatchObject({ timedOut: true, cancelled: false, exitCode: null });
  });

  it('ends a hanging process on cancellation, as cancelled', async () => {
    const runner = new FakeProcessRunner().when(['slow'], { hang: true });
    const source = new CancellationTokenSource();
    const running = runner.run({ argv: ['slow'], token: source.token });
    setTimeout(() => source.cancel(), 20);
    expect(await running).toMatchObject({ cancelled: true, timedOut: false });
  });

  it('does not run when the token is already cancelled', async () => {
    const runner = new FakeProcessRunner().when(['tool'], { stdout: 'ran' });
    const source = new CancellationTokenSource();
    source.cancel();
    const r = await runner.run({ argv: ['tool'], token: source.token });
    expect(r.cancelled).toBe(true);
    expect(r.stdout).toBe('');
  });

  it('waits for a delay before finishing', async () => {
    const runner = new FakeProcessRunner().when(['tool'], { delayMs: 40, stdout: 'late' });
    const started = Date.now();
    expect((await runner.run({ argv: ['tool'] })).stdout).toBe('late');
    expect(Date.now() - started).toBeGreaterThanOrEqual(30);
  });

  it('spawns: records stdin writes and kills on request', async () => {
    const runner = new FakeProcessRunner().when(['server'], { hang: true });
    const proc = runner.spawn({ argv: ['server'], keepStdinOpen: true });
    proc.write('hello');
    proc.write(new TextEncoder().encode(' ü'));
    expect(runner.stdinWrites[0]).toEqual(['hello', ' ü']);
    proc.kill();
    expect((await proc.result).cancelled).toBe(true);
  });

  it('finds only the executables it was told about', async () => {
    const runner = new FakeProcessRunner().provide('git').provide('claude', '/opt/claude');
    expect(await runner.findExecutable('git')).toBe('/usr/bin/git');
    expect(await runner.findExecutable('claude')).toBe('/opt/claude');
    expect(await runner.findExecutable('/somewhere/git')).toBe('/usr/bin/git');
    expect(await runner.findExecutable('latexmk')).toBeUndefined();
  });
});
