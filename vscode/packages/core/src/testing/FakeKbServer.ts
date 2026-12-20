import http from 'node:http';

export const FAKE_KB_TOKEN = 'acadus_pat_0123456789ab_secretsecretsecret';

/**
 * A stand-in for an acadus-kb org server's `/api/me`, on a free local port: a token in `tokens` gets the
 * account and the knowledge bases in `kbs`; any other gets 401, the way the real server answers an unknown,
 * revoked, or expired one. `requests` holds every request as `PATH authorization-header`, so a test can see
 * what was sent where. Kotlin: `FakeKbServer`.
 */
export class FakeKbServer {
  readonly requests: string[] = [];
  redirectTo: string | undefined;
  body: string | undefined;
  private readonly server: http.Server;
  private port = 0;

  private constructor(
    readonly tokens: Set<string>,
    readonly email: string,
    public kbs: [slug: string, name: string, role: string][],
  ) {
    this.server = http.createServer((req, res) => this.handle(req, res));
  }

  static async start(
    options: {
      tokens?: Iterable<string>;
      email?: string;
      kbs?: [string, string, string][];
    } = {},
  ): Promise<FakeKbServer> {
    const fake = new FakeKbServer(
      new Set(options.tokens ?? [FAKE_KB_TOKEN]),
      options.email ?? 'alice@example.org',
      options.kbs ?? [
        ['hall', 'HALL', 'reader'],
        ['research-commons', 'Research commons', 'contributor'],
      ],
    );
    await new Promise<void>((resolve) => fake.server.listen(0, '127.0.0.1', resolve));
    const address = fake.server.address();
    fake.port = typeof address === 'object' && address ? address.port : 0;
    return fake;
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const auth = String(req.headers['authorization'] ?? '');
    const pathname = new URL(req.url ?? '/', 'http://x').pathname;
    this.requests.push(`${pathname} ${auth}`);
    let status: number;
    let text: string;
    if (this.redirectTo !== undefined) {
      res.setHeader('Location', this.redirectTo);
      status = 302;
      text = '';
    } else if (pathname !== '/api/me') {
      status = 404;
      text = '{"error":"not found"}';
    } else if (!this.tokens.has(auth.replace(/^Bearer /, ''))) {
      status = 401;
      text = '{"error":"invalid token"}';
    } else if (this.body !== undefined) {
      status = 200;
      text = this.body;
    } else {
      status = 200;
      text = this.meJson();
    }
    res.setHeader('Content-Type', 'application/json');
    res.statusCode = status;
    res.end(text);
  }

  private meJson(): string {
    const list = this.kbs
      .map(
        ([slug, name, role]) =>
          `{"slug":"${slug}","name":"${name}","kind":"shared","created_at":"2026-10-16T00:00:00Z","role":"${role}"}`,
      )
      .join(',');
    return `{"email":"${this.email}","name":"Alice","admin":false,"via":"pat","csrf_token":null,"mode":"token","version":"2.0.0","token":{"kb_scoped":false,"read_only":false},"kbs":[${list}]}`;
  }

  close(): Promise<void> {
    this.server.closeAllConnections();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}
