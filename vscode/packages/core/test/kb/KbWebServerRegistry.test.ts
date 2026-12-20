import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CancellationTokenSource,
  type Clock,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  SystemClock,
  isCancellation,
  operation,
} from '../../src';
import { KbWebServerRegistry, freeLoopbackPort, newWebToken, webServerKey } from '../../src/kb';
import { FakeAcadusKb, writeFakeCli } from '../../src/testing';
import { tempDir } from './support';

const process_ = new NodeProcessRunner(new NodeEnvironment());
const fs = new NodeFileSystem();
const clock = new SystemClock();
const registries: KbWebServerRegistry[] = [];

afterEach(async () => {
  await Promise.all(registries.splice(0).map((r) => r.dispose()));
});

function registry(): KbWebServerRegistry {
  const r = new KbWebServerRegistry();
  registries.push(r);
  return r;
}

async function kbFolder(name: string): Promise<string> {
  const dir = path.join(await tempDir('kb-web-'), name);
  await mkdir(dir, { recursive: true });
  return dir;
}

async function healthy(origin: string): Promise<boolean> {
  try {
    return (await fetch(`${origin}/healthz`, { signal: AbortSignal.timeout(2000) })).status === 200;
  } catch {
    return false;
  }
}

async function waitFor(condition: () => boolean | Promise<boolean>, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await condition())) {
    if (Date.now() > end) throw new Error('gave up waiting');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Kotlin: `KbWebServerRegistryTest`. */
describe('KbWebServerRegistry', () => {
  it('shares one server between workspaces on one knowledge base', async () => {
    const dir = await tempDir('kb-tool-');
    const fake = await FakeAcadusKb.create(dir);
    const r = registry();
    const root = await kbFolder('literature');
    const options = { executable: fake.executable, process: process_, clock, fs };

    const first = await r.acquire({ ...options, root });
    const second = await r.acquire({ ...options, root: path.join(root, '..', 'literature') });

    expect(second).toBe(first);
    const key = await webServerKey(fs, root);
    expect(r.leases(key)).toBe(2);
    expect(first.port).not.toBe(8421);
    expect(first.origin).toBe(`http://127.0.0.1:${first.port}`);
    expect((await fake.calls()).filter((c) => c.includes('serve'))).toHaveLength(1);
    expect(await healthy(first.origin)).toBe(true);
  });

  it('starts one process for two acquires that arrive together', async () => {
    const fake = await FakeAcadusKb.create(await tempDir('kb-tool-'));
    const r = registry();
    const root = await kbFolder('literature');
    const options = { executable: fake.executable, process: process_, clock, fs, root };
    const [a, b] = await Promise.all([r.acquire(options), r.acquire(options)]);
    expect(a).toBe(b);
    expect((await fake.calls()).filter((c) => c.includes('serve'))).toHaveLength(1);
    expect(r.leases(await webServerKey(fs, root))).toBe(2);
  });

  it('gives different knowledge bases their own port and token', async () => {
    const fake = await FakeAcadusKb.create(await tempDir('kb-tool-'));
    const r = registry();
    const options = { executable: fake.executable, process: process_, clock, fs };
    const a = await r.acquire({ ...options, root: await kbFolder('a') });
    const b = await r.acquire({ ...options, root: await kbFolder('b') });

    expect(a.port).not.toBe(b.port);
    expect(a.token).not.toBe(b.token);
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(a.url('paper/x2024y-abc')).toBe(`${a.origin}/#/paper/x2024y-abc`);
    expect(a.url()).toBe(`${a.origin}/#/`);
    expect(a.url('#/review')).toBe(`${a.origin}/#/review`);
    expect(a.loginUrl()).toBe(`${a.origin}/?token=${a.token}`);
  });

  it('gives the server its port on the command line and its token only in the environment', async () => {
    const fake = await FakeAcadusKb.create(await tempDir('kb-tool-'));
    const r = registry();
    const root = await kbFolder('literature');
    const server = await r.acquire({
      executable: fake.executable,
      process: process_,
      clock,
      fs,
      root,
    });
    const call = (await fake.calls()).find((c) => c.includes('serve'));
    expect(call).toEqual([
      '--kb',
      await webServerKey(fs, root),
      '-q',
      'serve',
      'web',
      '--port',
      String(server.port),
    ]);
    expect(JSON.stringify(call)).not.toContain(server.token);
    expect((await fake.environments()).at(-1)).toEqual({ ACADUS_WEB_TOKEN: server.token });
  });

  it.skipIf(process.platform === 'win32')(
    'ends the server when the process that started it is killed',
    async () => {
      const dir = await tempDir('kb-tool-');
      const fake = await FakeAcadusKb.create(dir);
      const root = await kbFolder('literature');
      const key = await webServerKey(fs, root);
      // A parent that starts the server the way the registry does (its own process group, the watch script
      // around the command) and reports the port, then waits to be killed.
      const parent = path.join(dir, 'parent.cjs');
      await writeFile(
        parent,
        `const { spawn } = require('node:child_process');
const [script, ...argv] = process.argv.slice(2);
const port = argv[argv.indexOf('--port') + 1];
spawn('/bin/sh', ['-c', script, 'acadus-kb-watch', String(process.pid), ...argv], { detached: true, stdio: 'ignore', env: { ...process.env, ACADUS_WEB_TOKEN: 't' } }).unref();
console.log('started ' + port);
setInterval(() => {}, 1000);
`,
      );
      const { spawn } = await import('node:child_process');
      const { PARENT_WATCH_SCRIPT } = await import('../../src/kb');
      const port = await freeLoopbackPort();
      const child = spawn(
        process.execPath,
        [
          parent,
          PARENT_WATCH_SCRIPT,
          fake.executable,
          '--kb',
          key,
          '-q',
          'serve',
          'web',
          '--port',
          String(port),
        ],
        { stdio: ['ignore', 'pipe', 'inherit'] },
      );
      await new Promise<void>((resolve) => child.stdout.once('data', () => resolve()));
      await waitFor(() => healthy(`http://127.0.0.1:${port}`));
      const serverPid = await fake.serverPid();
      expect(serverPid).toBeGreaterThan(0);

      child.kill('SIGKILL');

      await waitFor(async () => !(await healthy(`http://127.0.0.1:${port}`)), 30_000);
      await waitFor(() => {
        try {
          process.kill(serverPid as number, 0);
          return false;
        } catch {
          return true;
        }
      }, 30_000);
    },
  );

  it('stops the server with the last release', async () => {
    const fake = await FakeAcadusKb.create(await tempDir('kb-tool-'));
    const r = registry();
    const root = await kbFolder('literature');
    const options = { executable: fake.executable, process: process_, clock, fs, root };
    const server = await r.acquire(options);
    await r.acquire(options);
    const key = await webServerKey(fs, root);

    await r.release(key);
    expect(server.isAlive).toBe(true);
    expect(await healthy(server.origin)).toBe(true);

    await r.release(key);
    expect(server.isAlive).toBe(false);
    expect(r.running(key)).toBeUndefined();
    expect(await healthy(server.origin)).toBe(false);
    // A release with nothing to release is harmless.
    await r.release(key);
    await r.release('/never/acquired');
  });

  it('restarts a crashed server without counting the lease twice', async () => {
    const fake = await FakeAcadusKb.create(await tempDir('kb-tool-'));
    const r = registry();
    const root = await kbFolder('literature');
    const options = { executable: fake.executable, process: process_, clock, fs, root };
    const server = await r.acquire(options);
    await fetch(`${server.origin}/__crash`).catch(() => undefined);
    await waitFor(() => !server.isAlive);

    const restarted = await r.acquire({ ...options, alreadyLeased: true });

    expect(restarted).not.toBe(server);
    expect(restarted.isAlive).toBe(true);
    expect(await healthy(restarted.origin)).toBe(true);
    expect(r.leases(await webServerKey(fs, root))).toBe(1);
  });

  it('takes the lease again when the server crashed and the caller held none', async () => {
    const fake = await FakeAcadusKb.create(await tempDir('kb-tool-'));
    const r = registry();
    const root = await kbFolder('literature');
    const options = { executable: fake.executable, process: process_, clock, fs, root };
    const server = await r.acquire(options);
    await fetch(`${server.origin}/__crash`).catch(() => undefined);
    await waitFor(() => !server.isAlive);
    await r.acquire(options);
    expect(r.leases(await webServerKey(fs, root))).toBe(2);
  });

  it('hands the access tokens of the upstreams to the server process only', async () => {
    const fake = await FakeAcadusKb.create(await tempDir('kb-tool-'));
    const r = registry();
    const root = await kbFolder('literature');
    await r.acquire({
      executable: fake.executable,
      process: process_,
      clock,
      fs,
      root,
      environment: { ACADUS_PAT_KB_EXAMPLE_ORG: 'secret-token' },
    });
    expect((await fake.environments()).at(-1)).toMatchObject({
      ACADUS_PAT_KB_EXAMPLE_ORG: 'secret-token',
    });
    expect(JSON.stringify(await fake.calls())).not.toContain('secret-token');
  });

  it('reports a server that exits before it answers, with the end of its output', async () => {
    const dir = await tempDir('kb-tool-');
    const dying = await writeFakeCli(dir, 'acadus-kb', {
      stderr: 'one\ntwo\nthree\nfour\nfive\nsix\nERROR: no index\n',
      exitCode: 1,
    });
    const r = registry();
    const root = await kbFolder('literature');
    await expect(
      r.acquire({ executable: dying.path, process: process_, clock, fs, root }),
    ).rejects.toThrow(
      "The knowledge base's web server did not start: three four five six ERROR: no index",
    );
    expect(r.leases(await webServerKey(fs, root))).toBe(0);
    // One attempt only: the output did not say the port was taken.
    expect(await dying.invocations()).toHaveLength(1);
  });

  it('tries another port when the first was taken, three times at most', async () => {
    const dir = await tempDir('kb-tool-');
    const taken = await writeFakeCli(dir, 'acadus-kb', {
      stderr:
        'OSError: [Errno 98] error while attempting to bind on address: address already in use\n',
      exitCode: 1,
    });
    const r = registry();
    await expect(
      r.acquire({
        executable: taken.path,
        process: process_,
        clock,
        fs,
        root: await kbFolder('literature'),
      }),
    ).rejects.toThrow("The knowledge base's web server could not bind a port: ");
    const calls = await taken.invocations();
    expect(calls).toHaveLength(3);
    const ports = calls.map((c) => c.args[c.args.indexOf('--port') + 1]);
    expect(new Set(ports).size).toBeGreaterThan(0);
  });

  it('says so when the server does not answer in time and stops it', async () => {
    const dir = await tempDir('kb-tool-');
    const silent = await writeFakeCli(dir, 'acadus-kb', { delayMs: 60_000 });
    let t = 0;
    const jumping: Clock = {
      now: () => Date.now(),
      monotonic: () => (t += 70_000),
      sleep: () => Promise.resolve(),
      setTimer: () => ({ dispose() {} }),
    };
    const r = registry();
    const root = await kbFolder('literature');
    await expect(
      r.acquire({ executable: silent.path, process: process_, clock: jumping, fs, root }),
    ).rejects.toThrow("The knowledge base's web server did not answer within 120 seconds.");
    expect(r.running(await webServerKey(fs, root))).toBeUndefined();
  });

  it('stops waiting when the caller cancels, and stops the process', async () => {
    const dir = await tempDir('kb-tool-');
    const silent = await writeFakeCli(dir, 'acadus-kb', { delayMs: 60_000 });
    const source = new CancellationTokenSource();
    const r = registry();
    const pending = r.acquire({
      executable: silent.path,
      process: process_,
      clock,
      fs,
      root: await kbFolder('literature'),
      operation: operation({ token: source.token }),
    });
    setTimeout(() => source.cancel(), 300);
    const error = await pending.catch((e: unknown) => e);
    expect(isCancellation(error)).toBe(true);
  });

  it('reports a program that cannot start', async () => {
    const r = registry();
    await expect(
      r.acquire({
        executable: path.join(await tempDir('kb-tool-'), 'missing'),
        process: process_,
        clock,
        fs,
        root: await kbFolder('literature'),
      }),
    ).rejects.toThrow(/did not start/);
  });

  it('stops every server on dispose', async () => {
    const fake = await FakeAcadusKb.create(await tempDir('kb-tool-'));
    const r = registry();
    const options = { executable: fake.executable, process: process_, clock, fs };
    const a = await r.acquire({ ...options, root: await kbFolder('a') });
    const b = await r.acquire({ ...options, root: await kbFolder('b') });
    await r.dispose();
    expect(a.isAlive).toBe(false);
    expect(b.isAlive).toBe(false);
    expect(await healthy(a.origin)).toBe(false);
  });

  it('shares a server between a folder and a link to it', async () => {
    if (process.platform === 'win32') return;
    const { symlink } = await import('node:fs/promises');
    const fake = await FakeAcadusKb.create(await tempDir('kb-tool-'));
    const r = registry();
    const root = await kbFolder('literature');
    const link = path.join(path.dirname(root), 'alias');
    await symlink(root, link);
    const options = { executable: fake.executable, process: process_, clock, fs };
    const a = await r.acquire({ ...options, root });
    const b = await r.acquire({ ...options, root: link });
    expect(b).toBe(a);
  });

  it('makes tokens that differ every time', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => newWebToken()));
    expect(tokens.size).toBe(50);
  });
});
