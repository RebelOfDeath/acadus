import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

export interface FakeReply {
  status?: number;
  body?: string;
  /** Never answer, to test timeouts. */
  hang?: boolean;
}

export type FakeRoute = (url: URL, request: IncomingMessage) => FakeReply | undefined;

/**
 * A local HTTP server standing in for Zotero's local API on 127.0.0.1. The tests never talk to the real
 * Zotero API. `routes` are tried in order; a request that no route answers gets 404.
 */
export class FakeZoteroServer {
  readonly requests: string[] = [];
  private readonly sockets = new Set<Socket>();

  private constructor(
    private readonly server: Server,
    readonly baseUrl: string,
    readonly port: number,
  ) {}

  static async start(routes: FakeRoute[] | FakeRoute): Promise<FakeZoteroServer> {
    const list = Array.isArray(routes) ? routes : [routes];
    const holder: { self?: FakeZoteroServer } = {};
    const server = createServer((request: IncomingMessage, response: ServerResponse) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      holder.self?.requests.push(request.url ?? '');
      for (const route of list) {
        const reply = route(url, request);
        if (reply === undefined) continue;
        if (reply.hang) return;
        response.writeHead(reply.status ?? 200, {
          'content-type': 'application/json; charset=utf-8',
        });
        response.end(reply.body ?? '[]');
        return;
      }
      response.writeHead(404);
      response.end('not found');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const self = new FakeZoteroServer(server, `http://127.0.0.1:${port}`, port);
    holder.self = self;
    server.on('connection', (socket) => {
      self.sockets.add(socket);
      socket.on('close', () => self.sockets.delete(socket));
    });
    return self;
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}
