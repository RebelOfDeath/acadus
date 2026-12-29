/** Where a presentation goes before the browser opens it. No `vscode` import. */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const KEPT = 20;

/** Writes the presentation of `deck` to `folder`: one file for each deck, so a reload in the browser shows the newest. */
export async function writePresentation(
  folder: string,
  deck: string,
  html: string,
): Promise<string> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const file = path.join(
    folder,
    `${createHash('sha256').update(deck).digest('hex').slice(0, 24)}.html`,
  );
  const partial = `${file}.${randomBytes(6).toString('hex')}.part`;
  try {
    await writeFile(partial, html, { mode: 0o600 });
    await rename(partial, file);
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
  const kept = await Promise.all(
    (await readdir(folder))
      .filter((name) => name.endsWith('.html'))
      .map(async (name) => {
        const found = path.join(folder, name);
        return { found, at: (await stat(found).catch(() => undefined))?.mtimeMs ?? 0 };
      }),
  );
  kept.sort((a, b) => b.at - a.at);
  for (const { found } of kept.slice(KEPT)) if (found !== file) await rm(found, { force: true });
  return file;
}

/**
 * Serves presentations to a browser on another machine than their files, which reaches this one through the port that
 * the editor forwards. Only this machine can connect, and only an address with the secret of a file gets it.
 */
export class PresentationServer {
  private readonly files = new Map<string, string>();
  private server: Promise<Server> | undefined;

  /** The address of `file` on this machine. */
  async urlOf(file: string): Promise<string> {
    this.server ??= this.listen();
    let secret = [...this.files].find(([, known]) => known === file)?.[0];
    if (secret === undefined) {
      secret = randomBytes(24).toString('hex');
      this.files.set(secret, file);
    }
    try {
      const { port } = (await this.server).address() as AddressInfo;
      return `http://127.0.0.1:${port}/${secret}`;
    } catch (error) {
      this.server = undefined;
      throw error;
    }
  }

  private listen(): Promise<Server> {
    const server = createServer((request, response) => {
      const file = this.files.get((request.url ?? '').slice(1).replace(/\?.*$/, ''));
      const answer = (status: number, body = ''): void => {
        response.writeHead(status, {
          'content-type': status === 200 ? 'text/html; charset=utf-8' : 'text/plain',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
        });
        response.end(request.method === 'HEAD' ? undefined : body);
      };
      if (!file || (request.method !== 'GET' && request.method !== 'HEAD')) return answer(404);
      readFile(file, 'utf8').then(
        (html) => answer(200, html),
        () => answer(404),
      );
    });
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        // The window may close while the browser keeps a connection.
        server.unref();
        resolve(server);
      });
    });
  }

  dispose(): void {
    void this.server?.then(
      (server) => {
        server.close();
        server.closeAllConnections();
      },
      () => undefined,
    );
    this.server = undefined;
    this.files.clear();
  }
}
