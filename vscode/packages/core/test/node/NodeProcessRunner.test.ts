import { chmod, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CancellationTokenSource, type ProcessResult, processSucceeded } from '../../src/contracts';
import { NodeEnvironment, NodeProcessRunner } from '../../src/node';
import { useTempProjects } from '../../src/testing/vitest';

// Real child processes: on a loaded machine one can need many seconds to start or to die. Tests therefore wait
// for the child to report that it runs before they rely on it, keep timeouts that must fire while the child
// is running generous, and have no wall-clock upper bounds. A kill that failed shows as a hung test.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

/** Long enough that a slow start cannot beat a timeout the test needs to fire on a running child. */
const RUNNING_TIMEOUT_MS = 5_000;

const node = process.execPath;
const posix = process.platform !== 'win32';
const runner = new NodeProcessRunner(new NodeEnvironment());

function js(code: string, ...args: string[]) {
  return { argv: [node, '-e', code, ...args] };
}

/** True while a process with this id exists. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitUntilDead(pid: number, ms = 60_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!alive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !alive(pid);
}

describe('NodeProcessRunner.run', () => {
  const projects = useTempProjects();

  it('captures stdout, stderr and the exit code', async () => {
    const r = await runner.run(
      js("process.stdout.write('out'); process.stderr.write('err'); process.exit(3)"),
    );
    expect(r).toMatchObject({
      exitCode: 3,
      stdout: 'out',
      stderr: 'err',
      timedOut: false,
      cancelled: false,
    });
    expect(r.startError).toBeUndefined();
    expect(processSucceeded(r)).toBe(false);
  });

  it('reports success for exit code 0', async () => {
    const r = await runner.run(js('0'));
    expect(processSucceeded(r)).toBe(true);
    expect(r.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('passes arguments unchanged: spaces, quotes, unicode, shell characters', async () => {
    const tricky = ['a b', 'say "hi"', "it's", 'ünï 项目 🧪', '$HOME', '`x`', '*', '&& echo', ''];
    const r = await runner.run(
      js('process.stdout.write(JSON.stringify(process.argv.slice(1)))', ...tricky),
    );
    expect(JSON.parse(r.stdout)).toEqual(tricky);
  });

  it('writes stdin and closes it', async () => {
    const r = await runner.run({
      argv: [
        node,
        '-e',
        "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>process.stdout.write(d.toUpperCase()))",
      ],
      stdin: 'héllo\r\nwörld',
    });
    expect(r.stdout).toBe('HÉLLO\r\nWÖRLD');
  });

  it('closes stdin by default, so a program that reads it ends', async () => {
    const r = await runner.run({
      argv: [
        node,
        '-e',
        "process.stdin.on('data',()=>{}).on('end',()=>process.stdout.write('eof'))",
      ],
      timeoutMs: 10_000,
    });
    expect(r.stdout).toBe('eof');
  });

  it('adds environment variables and removes those set to undefined', async () => {
    const env = new NodeEnvironment({ env: { ...process.env, KEEP_ME: 'base', DROP_ME: 'base' } });
    const r = await new NodeProcessRunner(env).run({
      argv: [
        node,
        '-e',
        "process.stdout.write([process.env.KEEP_ME,process.env.DROP_ME??'-',process.env.ADDED].join(','))",
      ],
      env: { ADDED: 'ü', DROP_ME: undefined },
    });
    expect(r.stdout).toBe('base,-,ü');
  });

  it('gives the process only the environment of the Environment seam', async () => {
    const env = new NodeEnvironment({ env: { PATH: process.env['PATH'], ONLY: 'this' } });
    const r = await new NodeProcessRunner(env).run(
      js('process.stdout.write(String(process.env.HOME === undefined) + process.env.ONLY)'),
    );
    expect(r.stdout).toBe('truethis');
  });

  it('runs in the given working directory, also one with spaces and unicode', async () => {
    const p = await projects.create(undefined, { hostileName: true });
    const r = await runner.run({ ...js('process.stdout.write(process.cwd())'), cwd: p.dir });
    expect(r.stdout).toBe(p.dir);
  });

  it('reports a missing working directory as a start error', async () => {
    const p = await projects.create();
    const r = await runner.run({ ...js('0'), cwd: p.resolve('nope') });
    expect(r.startError?.code).toBe('ENOENT');
    expect(r.startError?.message).toContain('working directory');
    expect(r.exitCode).toBeNull();
  });

  it('reports a working directory that is a file as ENOTDIR', async () => {
    const p = await projects.create(undefined, { files: { 'f.txt': 'x' } });
    const r = await runner.run({ ...js('0'), cwd: p.resolve('f.txt') });
    expect(r.startError?.code).toBe('ENOTDIR');
  });

  it('reports a missing program as ENOENT without throwing', async () => {
    const r = await runner.run({ argv: ['definitely-not-a-program-acadus'] });
    expect(r.startError?.code).toBe('ENOENT');
    expect(r.startError?.message).toContain('definitely-not-a-program-acadus');
    expect(processSucceeded(r)).toBe(false);
  });

  it('reports a missing program given as a path', async () => {
    const p = await projects.create();
    const r = await runner.run({ argv: [p.resolve('bin/missing')] });
    expect(r.startError?.code).toBe('ENOENT');
  });

  it('rejects an empty command line as a start error', async () => {
    const r = await runner.run({ argv: [] });
    expect(r.startError?.code).toBe('EINVAL');
  });

  it.skipIf(!posix)('reports a file that is not executable as a start error', async () => {
    const p = await projects.create(undefined, { files: { 'script.sh': '#!/bin/sh\necho hi\n' } });
    await chmod(p.resolve('script.sh'), 0o644);
    const r = await runner.run({ argv: [p.resolve('script.sh')] });
    expect(r.startError).toBeDefined();
    expect(r.exitCode).toBeNull();
  });

  it('decodes output as UTF-8 and keeps CRLF in the captured text', async () => {
    const r = await runner.run(js("process.stdout.write('äö\\r\\nüß\\r\\n')"));
    expect(r.stdout).toBe('äö\r\nüß\r\n');
  });

  describe('line callbacks', () => {
    it('deliver complete lines without line endings, for \\n and \\r\\n, and the last unterminated line', async () => {
      const lines: string[] = [];
      await runner.run({
        ...js("process.stdout.write('one\\r\\ntwo\\nthree\\r\\n\\r\\nlast')"),
        onStdoutLine: (l) => lines.push(l),
      });
      expect(lines).toEqual(['one', 'two', 'three', '', 'last']);
    });

    it('join a line that arrives in several chunks, and multi-byte characters split between chunks', async () => {
      const lines: string[] = [];
      const script = `
        const bytes = Buffer.from('ab😀cd\\nsecond line ü\\n');
        let i = 0;
        const timer = setInterval(() => {
          process.stdout.write(bytes.subarray(i, i + 3));
          i += 3;
          if (i >= bytes.length) { clearInterval(timer); }
        }, 5);
      `;
      await runner.run({ ...js(script), onStdoutLine: (l) => lines.push(l) });
      expect(lines).toEqual(['ab😀cd', 'second line ü']);
    });

    it('separate stdout and stderr', async () => {
      const out: string[] = [];
      const err: string[] = [];
      await runner.run({
        ...js("console.log('o1'); console.error('e1'); console.log('o2')"),
        onStdoutLine: (l) => out.push(l),
        onStderrLine: (l) => err.push(l),
      });
      expect(out).toEqual(['o1', 'o2']);
      expect(err).toEqual(['e1']);
    });

    it('keep working when a callback throws', async () => {
      const r = await runner.run({
        ...js("console.log('a'); console.log('b')"),
        onStdoutLine: () => {
          throw new Error('callback failed');
        },
      });
      expect(r.stdout).toBe('a\nb\n');
    });
  });

  describe('huge output', () => {
    it('keeps only maxCaptureBytes in the result and marks it truncated, while the line callback sees every line', async () => {
      let lineCount = 0;
      const r = await runner.run({
        ...js(`
          const chunk = ('x'.repeat(99) + '\\n').repeat(1000);
          for (let i = 0; i < 300; i++) process.stdout.write(chunk);
        `),
        maxCaptureBytes: 1_000_000,
        onStdoutLine: () => lineCount++,
        timeoutMs: 60_000,
      });
      expect(r.exitCode).toBe(0);
      expect(r.stdout.length).toBe(1_000_000);
      expect(r.stdoutTruncated).toBe(true);
      expect(r.stderrTruncated).toBe(false);
      expect(lineCount).toBe(300_000);
    }, 70_000);

    it('does not truncate output below the limit', async () => {
      const r = await runner.run({
        ...js("process.stdout.write('y'.repeat(5000))"),
        maxCaptureBytes: 5000,
      });
      expect(r.stdout.length).toBe(5000);
      expect(r.stdoutTruncated).toBe(false);
    });

    it('drains a large stream without callbacks', async () => {
      const r = await runner.run({
        ...js("for (let i = 0; i < 200; i++) process.stdout.write('z'.repeat(1_000_000))"),
        maxCaptureBytes: 10,
        timeoutMs: 60_000,
      });
      expect(r.exitCode).toBe(0);
      expect(r.stdout).toBe('z'.repeat(10));
    }, 70_000);
  });

  describe('timeout', () => {
    it('kills a process that runs too long and says so', async () => {
      const r = await runner.run({ ...js('setInterval(()=>{},1000)'), timeoutMs: 300 });
      expect(r.timedOut).toBe(true);
      expect(r.cancelled).toBe(false);
      expect(processSucceeded(r)).toBe(false);
    });

    it('keeps the output written before the kill', async () => {
      const r = await runner.run({
        ...js("process.stdout.write('partial'); setInterval(()=>{},1000)"),
        timeoutMs: RUNNING_TIMEOUT_MS,
      });
      expect(r.timedOut).toBe(true);
      expect(r.stdout).toBe('partial');
    });

    it.skipIf(!posix)('kills the whole process tree, not only the first process', async () => {
      const script = `
        const { spawn } = require('node:child_process');
        const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
        const grandchild = spawn(process.execPath, ['-e', "require('node:child_process').spawn(process.execPath, ['-e','setInterval(()=>{},1000)'], {stdio:'ignore'}); setInterval(()=>{},1000)"], { stdio: 'ignore' });
        process.stdout.write(child.pid + ' ' + grandchild.pid + '\\n');
        setInterval(() => {}, 1000);
      `;
      const r = await runner.run({
        ...js(script),
        timeoutMs: RUNNING_TIMEOUT_MS,
        killGraceMs: 300,
      });
      expect(r.timedOut).toBe(true);
      const [a, b] = r.stdout.trim().split(' ').map(Number);
      expect(a).toBeGreaterThan(0);
      expect(await waitUntilDead(a!)).toBe(true);
      expect(await waitUntilDead(b!)).toBe(true);
    });

    it.skipIf(!posix)('escalates to SIGKILL for a process that ignores SIGTERM', async () => {
      // the handler must be installed before the timeout fires, or SIGTERM would end the process
      const r = await runner.run({
        ...js("process.on('SIGTERM', () => {}); setInterval(()=>{},1000)"),
        timeoutMs: RUNNING_TIMEOUT_MS,
        killGraceMs: 300,
      });
      expect(r.timedOut).toBe(true);
      expect(r.signal).toBe('SIGKILL');
    });
  });

  describe('cancellation', () => {
    it('cancelling mid-run ends the process and says cancelled', async () => {
      const source = new CancellationTokenSource();
      const running = runner.run({ ...js('setInterval(()=>{},1000)'), token: source.token });
      setTimeout(() => source.cancel(), 200);
      const r = await running;
      expect(r.cancelled).toBe(true);
      expect(r.timedOut).toBe(false);
      expect(processSucceeded(r)).toBe(false);
    });

    it('does not start a process when the token is already cancelled', async () => {
      const source = new CancellationTokenSource();
      source.cancel();
      const r = await runner.run({
        ...js("require('fs').writeFileSync('should-not-exist','x')"),
        token: source.token,
      });
      expect(r.cancelled).toBe(true);
      expect(r.startError).toBeUndefined();
      expect(r.exitCode).toBeNull();
    });

    it.skipIf(!posix)('cancelling kills children too', async () => {
      const source = new CancellationTokenSource();
      const script = `
        const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
        process.stdout.write(String(child.pid) + '\\n');
        setInterval(() => {}, 1000);
      `;
      const lines: string[] = [];
      const running = runner.run({
        ...js(script),
        token: source.token,
        killGraceMs: 300,
        onStdoutLine: (l) => {
          lines.push(l);
          source.cancel();
        },
      });
      const r = await running;
      expect(r.cancelled).toBe(true);
      expect(await waitUntilDead(Number(lines[0]))).toBe(true);
    });

    it('a cancellation after the process ended changes nothing', async () => {
      const source = new CancellationTokenSource();
      const r = await runner.run({ ...js('0'), token: source.token });
      source.cancel();
      expect(r.cancelled).toBe(false);
      expect(processSucceeded(r)).toBe(true);
    });

    it('releases the cancellation listener when the process ends', async () => {
      const source = new CancellationTokenSource();
      let subscribed = 0;
      let disposed = 0;
      const token = {
        get isCancellationRequested() {
          return source.token.isCancellationRequested;
        },
        onCancellationRequested(listener: (e: unknown) => unknown) {
          subscribed++;
          const handle = source.token.onCancellationRequested(listener);
          return {
            dispose() {
              disposed++;
              handle.dispose();
            },
          };
        },
      };
      await runner.run({ ...js('0'), token });
      expect(subscribed).toBe(1);
      expect(disposed).toBe(1);
    });
  });

  it.skipIf(!posix)(
    'does not hang when a background process keeps the output pipes open',
    async () => {
      // the background process outlives the test's patience: the result must not wait for it
      const script = `
      const { spawn } = require('node:child_process');
      const bg = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'inherit', detached: true });
      bg.unref();
      process.stdout.write('started ' + bg.pid + '\\n');
    `;
      const r = await runner.run({ ...js(script), timeoutMs: 40_000 });
      const [word, pid] = r.stdout.trim().split(' ');
      try {
        expect(word).toBe('started');
        expect(r.exitCode).toBe(0);
        expect(r.timedOut).toBe(false);
        // the result came back while the background process still holds the pipes
        expect(alive(Number(pid))).toBe(true);
      } finally {
        if (pid) process.kill(Number(pid), 'SIGKILL');
      }
    },
  );

  it('reports the signal that ended a process', async () => {
    if (!posix) return;
    const r = await runner.run(js("process.kill(process.pid, 'SIGKILL')"));
    expect(r.signal).toBe('SIGKILL');
    expect(r.exitCode).toBeNull();
  });

  it('runs many processes at once', async () => {
    const results: ProcessResult[] = await Promise.all(
      Array.from({ length: 12 }, (_, i) => runner.run(js(`process.stdout.write(String(${i}))`))),
    );
    expect(results.map((r) => r.stdout)).toEqual(Array.from({ length: 12 }, (_, i) => String(i)));
  });
});

describe('NodeProcessRunner.spawn', () => {
  it('writes to an open stdin and ends the process by closing it', async () => {
    const proc = runner.spawn({
      argv: [
        node,
        '-e',
        "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>process.stdout.write('got:'+d))",
      ],
      keepStdinOpen: true,
    });
    proc.write('one ');
    proc.write('two');
    proc.closeStdin();
    const r = await proc.result;
    expect(r.stdout).toBe('got:one two');
  });

  it('kill ends the process and flags the result as cancelled; calling it twice is safe', async () => {
    let running!: () => void;
    const up = new Promise<void>((resolve) => (running = resolve));
    const proc = runner.spawn({
      ...js("process.stdout.write('up\\n'); setInterval(()=>{},1000)"),
      onStdoutLine: () => running(),
    });
    await up; // the child really runs
    expect(proc.pid).toBeGreaterThan(0);
    const pid = proc.pid as number;
    proc.kill();
    proc.kill();
    const r = await proc.result;
    expect(r.cancelled).toBe(true);
    expect(r.stdout).toBe('up\n');
    expect(await waitUntilDead(pid)).toBe(true);
    expect(() => proc.kill()).not.toThrow();
    expect(() => proc.write('x')).not.toThrow();
  });

  it('kill before the process starts leads to a cancelled result', async () => {
    const proc = runner.spawn(js('setInterval(()=>{},1000)'));
    proc.kill();
    const r = await proc.result;
    expect(r.cancelled).toBe(true);
  });
});

describe('NodeProcessRunner.findExecutable', () => {
  const projects = useTempProjects();

  it.skipIf(!posix)(
    'finds an executable file on PATH and skips files that are not executable',
    async () => {
      const p = await projects.create(undefined, {
        files: { 'bin/tool': '#!/bin/sh\n', 'bin2/tool': '#!/bin/sh\n' },
      });
      await chmod(p.resolve('bin/tool'), 0o644);
      await chmod(p.resolve('bin2/tool'), 0o755);
      const env = new NodeEnvironment({
        platform: 'linux',
        env: { PATH: `${p.resolve('bin')}:${p.resolve('bin2')}` },
      });
      expect(await new NodeProcessRunner(env).findExecutable('tool')).toBe(p.resolve('bin2/tool'));
    },
  );

  it.skipIf(!posix)('searches extra directories after PATH', async () => {
    const p = await projects.create(undefined, { files: { 'extra/uvtool': '#!/bin/sh\n' } });
    await chmod(p.resolve('extra/uvtool'), 0o755);
    const env = new NodeEnvironment({ platform: 'linux', env: { PATH: '/nonexistent' } });
    const finder = new NodeProcessRunner(env);
    expect(await finder.findExecutable('uvtool')).toBeUndefined();
    expect(await finder.findExecutable('uvtool', { extraDirs: [p.resolve('extra')] })).toBe(
      p.resolve('extra/uvtool'),
    );
  });

  it.skipIf(!posix)('checks a name with a separator as a path, relative to cwd', async () => {
    const p = await projects.create(undefined, {
      files: { 'bin/run': '#!/bin/sh\n', 'bin/data.txt': 'x' },
    });
    await chmod(p.resolve('bin/run'), 0o755);
    const finder = new NodeProcessRunner(new NodeEnvironment({ platform: 'linux', env: {} }));
    expect(await finder.findExecutable('./bin/run', { cwd: p.dir })).toBe(p.resolve('bin/run'));
    expect(await finder.findExecutable('bin/data.txt', { cwd: p.dir })).toBeUndefined();
    expect(await finder.findExecutable(p.resolve('bin/run'))).toBe(p.resolve('bin/run'));
  });

  it('finds the node program itself, and nothing for a folder with that name', async () => {
    const dirOfNode = path.dirname(node);
    const finder = new NodeProcessRunner(
      new NodeEnvironment({ env: { PATH: dirOfNode, PATHEXT: process.env['PATHEXT'] } }),
    );
    expect(await finder.findExecutable(path.basename(node))).toBe(node);
    const p = await projects.create(undefined, { files: { 'bin/tool/readme': 'x' } });
    const other = new NodeProcessRunner(new NodeEnvironment({ env: { PATH: p.resolve('bin') } }));
    expect(await other.findExecutable('tool')).toBeUndefined();
  });

  it('runs a program found through the Environment PATH', async () => {
    const p = await projects.create();
    if (!posix) return;
    await writeFile(p.resolve('hello'), '#!/bin/sh\necho "hello from $1"\n');
    await chmod(p.resolve('hello'), 0o755);
    const env = new NodeEnvironment({ env: { PATH: `${p.dir}:/usr/bin:/bin` } });
    const r = await new NodeProcessRunner(env).run({ argv: ['hello', 'ünï'] });
    expect(r.stdout).toBe('hello from ünï\n');
  });
});
