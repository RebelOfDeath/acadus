import { randomBytes } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import {
  type Clock,
  type FileSystem,
  type Logger,
  NO_OPERATION,
  NULL_LOGGER,
  type Operation,
  type ProcessRunner,
  type RunningProcess,
  throwIfCancelled,
} from '../contracts';
import { kbArgv } from './AcadusKbCli';

/** A running `acadus-kb serve web` for one knowledge base, on its own port with its own token. Kotlin: `KbWebServer`. */
export interface KbWebServer {
  readonly root: string;
  readonly port: number;
  /** The server's own token, kept in memory only. */
  readonly token: string;
  /** `http://127.0.0.1:<port>`. */
  readonly origin: string;
  /** A view of the single-page UI, such as `paper/<id>`, `concept/<slug>`, or `review`: `<origin>/#/<route>`. */
  url(route?: string): string;
  /** For the system browser: the server trades the token for its per-port cookie and redirects. */
  loginUrl(): string;
  /** False once the process has ended or is ending. */
  readonly isAlive: boolean;
}

class RunningWebServer implements KbWebServer {
  alive = true;

  constructor(
    readonly root: string,
    readonly port: number,
    readonly token: string,
    readonly process: RunningProcess,
  ) {
    void process.result.then(() => {
      this.alive = false;
    });
  }

  get origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  url(route = ''): string {
    return `${this.origin}/#/${route.trim().replace(/^#/, '').replace(/^\//, '')}`;
  }

  loginUrl(): string {
    return `${this.origin}/?token=${this.token}`;
  }

  get isAlive(): boolean {
    return this.alive;
  }
}

/** What `acquire` needs from the caller. */
export interface AcquireWebServerOptions {
  root: string;
  executable: string;
  process: ProcessRunner;
  clock: Clock;
  fs: FileSystem;
  /** The caller holds a lease already, so a restart after a crash does not count it twice. */
  alreadyLeased?: boolean;
  operation?: Operation;
  /** End the server when this process dies, even by `kill -9` (POSIX; default true). */
  watchParent?: boolean;
  /** Goes to the server process only: the access tokens of the knowledge base's upstreams. */
  environment?: Readonly<Record<string, string>>;
  log?: Logger;
}

interface Entry {
  server: RunningWebServer;
  leases: number;
}

/**
 * Runs the server (`$@` after the parent's pid) and ends it when the parent process is gone, however the
 * parent died: acadus-kb has no way to follow its parent (no stdin watch, no flag), so a shell watches the pid
 * once a second. A server that ends by itself ends the shell too. POSIX only; on Windows the server ends with
 * an orderly stop only.
 */
export const PARENT_WATCH_SCRIPT = `parent=$1; shift
"$@" &
child=$!
while kill -0 "$parent" 2>/dev/null && kill -0 "$child" 2>/dev/null; do sleep 1; done
kill -TERM 0 2>/dev/null
wait "$child" 2>/dev/null`;

const START_ATTEMPTS = 3;
const READY_TIMEOUT_MS = 120_000;
const POLL_MS = 250;
const MAX_OUTPUT_CHARS = 20_000;

/** A new token: 24 random bytes in URL-safe Base64 without padding. */
export function newWebToken(): string {
  return randomBytes(24).toString('base64url');
}

/** A free ephemeral port on the loopback interface (never acadus-kb's default 8421, which a user may be running by hand). */
export function freeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/** Projects that reach one folder by different paths (symlinks, `..`) share its server. */
export async function webServerKey(fs: FileSystem, root: string): Promise<string> {
  try {
    return await fs.realpath(root);
  } catch {
    return path.resolve(root);
  }
}

/**
 * One web server per knowledge base per editor window, shared by every open workspace that uses that
 * knowledge base and stopped when the last of them lets go. The first long-lived child process of the
 * plugin, so it owns the whole lifecycle: a free port picked here, a random token kept in memory only, a
 * readiness probe, and a process-tree kill on release and on shutdown, since Ask and sync jobs started from
 * the UI spawn `claude` and `acadus-kb` children of their own. Kotlin: `adapters/kb/KbWebServerRegistry.kt`.
 */
export class KbWebServerRegistry {
  private readonly entries = new Map<string, Entry>();
  private readonly locks = new Map<string, Promise<unknown>>();

  /**
   * The server for `root`, started if needed. Each workspace takes one lease. Resolves when the server
   * answers, which on a first start includes building the knowledge base's index.
   */
  async acquire(options: AcquireWebServerOptions): Promise<KbWebServer> {
    const key = await webServerKey(options.fs, options.root);
    return this.locked(key, async () => {
      const entry = this.entries.get(key);
      if (entry?.server.isAlive) {
        if (!options.alreadyLeased) entry.leases++;
        return entry.server;
      }
      const server = await this.start(key, options);
      if (entry) {
        entry.server = server;
        if (!options.alreadyLeased) entry.leases++;
      } else {
        this.entries.set(key, { server, leases: 1 });
      }
      return server;
    });
  }

  /** Gives up one lease; the server stops when no other workspace holds one. */
  async release(key: string): Promise<void> {
    await this.locked(key, async () => {
      const entry = this.entries.get(key);
      if (!entry) return;
      entry.leases--;
      if (entry.leases <= 0) {
        this.entries.delete(key);
        await this.stop(entry.server);
      }
    });
  }

  /** For tests and status: the live server for `key`, without starting or leasing one. */
  running(key: string): KbWebServer | undefined {
    const server = this.entries.get(key)?.server;
    return server?.isAlive ? server : undefined;
  }

  leases(key: string): number {
    return this.entries.get(key)?.leases ?? 0;
  }

  /** Stops every server and waits until their processes ended. */
  async dispose(): Promise<void> {
    const all = [...this.entries.values()].map((e) => e.server);
    this.entries.clear();
    await Promise.all(all.map((server) => this.stop(server)));
  }

  private async locked<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    const run = previous.then(work, work);
    const tail = run.catch(() => undefined);
    this.locks.set(key, tail);
    try {
      return await run;
    } finally {
      if (this.locks.get(key) === tail) this.locks.delete(key);
    }
  }

  private async start(root: string, options: AcquireWebServerOptions): Promise<RunningWebServer> {
    const log = options.log ?? NULL_LOGGER;
    const operation = options.operation ?? NO_OPERATION;
    let lastFailure = '';
    for (let attempt = 0; attempt < START_ATTEMPTS; attempt++) {
      throwIfCancelled(operation.token);
      const port = await freeLoopbackPort();
      const token = newWebToken();
      let output = '';
      const collect = (line: string): void => {
        if (output.length < MAX_OUTPUT_CHARS) output += `${line}\n`;
      };
      const serveArgv = kbArgv({
        executable: options.executable,
        kbRoot: root,
        args: ['serve', 'web', '--port', String(port)],
      });
      const child = options.process.spawn({
        argv:
          options.watchParent === false || process.platform === 'win32'
            ? serveArgv
            : [
                '/bin/sh',
                '-c',
                PARENT_WATCH_SCRIPT,
                'acadus-kb-watch',
                String(process.pid),
                ...serveArgv,
              ],
        cwd: root,
        // The server reads its token from `ACADUS_WEB_TOKEN`, so it is not in the process list.
        env: { ...(options.environment ?? {}), ACADUS_WEB_TOKEN: token },
        onStdoutLine: collect,
        onStderrLine: collect,
      });
      const server = new RunningWebServer(root, port, token, child);
      const ready = await this.awaitReady(server, options).catch(async (error: unknown) => {
        await this.stop(server);
        throw error;
      });
      if (ready) return server;
      await this.stop(server);
      lastFailure = output.trim();
      // Another process took the port between picking and binding: try a different one.
      if (!lastFailure.toLowerCase().includes('address already in use')) {
        log.warn('The knowledge base web server did not start.');
        throw new Error(
          `The knowledge base's web server did not start${
            lastFailure !== '' ? `: ${lastFailure.split('\n').slice(-5).join(' ')}` : '.'
          }`,
        );
      }
    }
    throw new Error(`The knowledge base's web server could not bind a port: ${lastFailure}`);
  }

  /** True when `/healthz` answered 200; false when the process ended first. Throws on timeout and on cancellation. */
  private async awaitReady(
    server: RunningWebServer,
    options: AcquireWebServerOptions,
  ): Promise<boolean> {
    const operation = options.operation ?? NO_OPERATION;
    const deadline = options.clock.monotonic() + READY_TIMEOUT_MS;
    while (options.clock.monotonic() < deadline) {
      throwIfCancelled(operation.token);
      if (!server.isAlive) return false;
      try {
        const response = await fetch(`${server.origin}/healthz`, {
          signal: AbortSignal.timeout(2000),
        });
        await response.arrayBuffer();
        if (response.status === 200) return true;
      } catch {
        // Not listening yet.
      }
      await options.clock.sleep(POLL_MS, operation.token);
    }
    throw new Error(
      `The knowledge base's web server did not answer within ${READY_TIMEOUT_MS / 1000} seconds.`,
    );
  }

  private async stop(server: RunningWebServer): Promise<void> {
    if (!server.isAlive) return;
    server.process.kill();
    await server.process.result;
  }
}

let shared: KbWebServerRegistry | undefined;

/** The registry of this extension host, shared by every workspace folder. */
export function sharedKbWebServers(): KbWebServerRegistry {
  shared ??= new KbWebServerRegistry();
  return shared;
}

/** Stops the shared servers; call it when the extension deactivates. */
export async function disposeSharedKbWebServers(): Promise<void> {
  const registry = shared;
  shared = undefined;
  await registry?.dispose();
}
