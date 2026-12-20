import net from 'node:net';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeAcadusKb, writeFakeCli } from '../../src/testing';
import {
  type HostedKb,
  KbServerAccountsKey,
  KbServerSessionKey,
  KbServers,
  KbUpstreams,
  KnowledgeBaseError,
  hostedKbUrl,
} from '../../src/kb';
import { FakeKbServer, FAKE_KB_TOKEN } from '../../src/testing';
import { type KbTestOptions, type KbTestWorkspace, kbWorkspace, tempDir } from './support';

const servers: FakeKbServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function fakeServer(tokens: string[] = [FAKE_KB_TOKEN]): Promise<FakeKbServer> {
  const server = await FakeKbServer.start({ tokens });
  servers.push(server);
  return server;
}

async function failure(work: Promise<unknown>): Promise<KnowledgeBaseError> {
  try {
    await work;
  } catch (error) {
    expect(error).toBeInstanceOf(KnowledgeBaseError);
    return error as KnowledgeBaseError;
  }
  throw new Error('expected a KnowledgeBaseError');
}

const kbs = (...slugs: string[]) =>
  slugs.map((slug) => ({ slug, name: slug, kind: 'shared', role: 'reader' }));
const accounts = (t: KbTestWorkspace) => t.workspace.get(KbServerAccountsKey);
const toml = (t: KbTestWorkspace) =>
  readFile(path.join(t.root, 'literature', 'acadus-kb.toml'), 'utf8');

/** A workspace with acadus-kb 2.0.0, signed in to `server`. */
async function signedIn(
  server: FakeKbServer,
  options: KbTestOptions = {},
  token = FAKE_KB_TOKEN,
): Promise<KbTestWorkspace> {
  const t = await kbWorkspace({ fake: { version: '2.0.0', ...options.fake }, ...options });
  await t.settings.update('acadus.knowledgeBase.serverUrl', server.url, 'workspace');
  await accounts(t).storePat(server.url, token);
  await accounts(t).signedIn(server.url, 'alice@example.org');
  return t;
}

async function useConnection(
  t: KbTestWorkspace,
  kind: 'folder' | 'command' | 'server',
): Promise<void> {
  await t.settings.update('acadus.knowledgeBase.connection', kind, 'workspace');
}

/** Kotlin: `KnowledgeBaseServerTest`. */
describe('KnowledgeBaseService without a server', () => {
  it('works with the old minimum and sends no token', async () => {
    const t = await kbWorkspace({ fake: { version: '1.1.0' } });
    const root = await t.kb.create();

    const plan = await t.kb.planSync();

    expect(t.kb.connection().kind).toBe('folder');
    expect(await t.kb.needsServerFeatures()).toBe(false);
    expect(await t.kb.toolProblem()).toBeUndefined();
    expect(plan.papers).toBe(2);
    const status = await t.kb.status();
    expect(status.present).toBe(true);
    expect(status.upstreams).toEqual([]);
    expect(status.location).toBe('literature/');
    expect(root).toBe(path.join(t.root, 'literature'));
    expect((await t.fake.environments()).every((e) => Object.keys(e).length === 0)).toBe(true);
  });

  it('needs the new minimum for subscriptions and for a server connection, and says why', async () => {
    const t = await kbWorkspace({ fake: { version: '1.1.0' } });
    const root = await t.kb.create();
    expect(await t.kb.toolProblem()).toBeUndefined();

    await writeFile(
      path.join(root, 'acadus-kb.toml'),
      '[kb]\nname = "x"\n\n[[upstreams]]\nname = "hall"\nurl = "https://kb.example.org/kb/hall"\n',
    );

    expect(await t.kb.needsServerFeatures()).toBe(true);
    const problem = await t.kb.toolProblem();
    expect(problem).toContain('2.0.0');
    expect(problem).toContain('server connection or subscriptions');
    expect((await failure(t.kb.planSync())).message).toContain('2.0.0');

    // A server connection needs it too, with no upstream in sight.
    await writeFile(path.join(root, 'acadus-kb.toml'), '[kb]\nname = "x"\n');
    await useConnection(t, 'server');
    expect(await t.kb.toolProblem()).toContain('2.0.0');
    // A command connection never asks for it.
    await useConnection(t, 'command');
    expect(await t.kb.needsServerFeatures()).toBe(false);
  });
});

describe('KnowledgeBaseService subscriptions and tokens', () => {
  it('writes the upstreams and hands the token to pull through its environment', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    const root = await t.kb.create();

    const added = await t.kb.subscribe(server.url, kbs('hall', 'research-commons'));

    const envName = KbServers.tokenEnv(server.url);
    expect(added.map((u) => u.name)).toEqual(['hall', 'research-commons']);
    const text = await toml(t);
    expect(text).toContain(
      `[[upstreams]]\nname = "hall"\nurl = "${server.url}/kb/hall"\ntoken_env = "${envName}"`,
    );
    expect((await t.fake.calls()).some((c) => c.includes('upstreams'))).toBe(true);

    const { result, pulls } = await t.kb.pull();

    expect(result.ok).toBe(true);
    expect(pulls.map((p) => [p.name, p.status])).toEqual([
      ['hall', 'pulled'],
      ['research-commons', 'pulled'],
    ]);
    expect((await t.fake.environments()).at(-1)).toEqual({ [envName]: FAKE_KB_TOKEN });
    expect((await t.kb.status()).upstreams.map((s) => s.upstream.name)).toEqual([
      'hall',
      'research-commons',
    ]);

    // The token is in the process environment and nowhere else.
    expect(JSON.stringify(await t.fake.calls())).not.toContain(FAKE_KB_TOKEN);
    expect(text).not.toContain(FAKE_KB_TOKEN);
    expect(JSON.stringify(accounts(t).all())).not.toContain(FAKE_KB_TOKEN);
    expect(t.platform.state.get('acadus.kb.servers')).toHaveLength(1);
    expect(await accounts(t).resolvePat(server.url)).toBe(FAKE_KB_TOKEN);
    expect(root).toBe(path.join(t.root, 'literature'));
    expect(JSON.stringify(t.platform.log)).not.toContain(FAKE_KB_TOKEN);
  });

  it('gives a token to pull, contribute and the web server, and to no other call', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();
    await t.kb.subscribe(server.url, kbs('hall'));

    await t.kb.planSync();
    await t.kb.probe();
    await t.kb.planAdd(['10.1000/x']);

    const withToken = (await t.fake.environments()).filter((e) =>
      Object.values(e).includes(FAKE_KB_TOKEN),
    );
    expect(withToken).toEqual([]);
  });

  it('adds nothing when subscribed twice and removes the entry on unsubscribe', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();
    await t.kb.subscribe(server.url, kbs('hall', 'research-commons'));

    expect(await t.kb.subscribe(server.url, kbs('hall'))).toEqual([]);
    await t.kb.unsubscribe(['hall']);

    expect(KbUpstreams.parse(await toml(t)).map((u) => u.name)).toEqual(['research-commons']);
    expect((await t.kb.subscriptionsOn(server.url)).map((u) => u.name)).toEqual([
      'research-commons',
    ]);

    // Removing a name that is not there writes and checks nothing.
    const before = (await t.fake.calls()).length;
    await t.kb.unsubscribe(['nothing']);
    expect((await t.fake.calls()).length).toBe(before);
  });

  it('names a second subscription to the same slug on another server apart', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();
    await t.kb.subscribe(server.url, kbs('hall'));
    await writeFile(
      path.join(t.root, 'literature', 'acadus-kb.toml'),
      (await toml(t)) + '\n[[upstreams]]\nname = "other"\nurl = "https://kb.example.org/kb/hall"\n',
    );
    const more = await t.kb.subscribe(server.url, kbs('research-commons'));
    expect(more.map((u) => u.name)).toEqual(['research-commons']);
  });

  it('undoes a change that acadus-kb refuses', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();
    const before = await toml(t);

    const error = await failure(t.kb.subscribe(server.url, kbs('hall', 'reject-me')));

    expect(error.message).toContain('was undone');
    expect(error.message).toContain('reject-me');
    expect(await toml(t)).toBe(before);
  });

  it('undoes an unsubscribe that acadus-kb refuses', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();
    await t.kb.subscribe(server.url, kbs('hall'));
    // reject-me stays in the file, so the check after the removal of hall fails.
    await writeFile(
      path.join(t.root, 'literature', 'acadus-kb.toml'),
      (await toml(t)) + '\n[[upstreams]]\nname = "reject-me"\npath = "../x"\n',
    );
    const before = await toml(t);
    expect((await failure(t.kb.unsubscribe(['hall']))).message).toContain('was undone');
    expect(await toml(t)).toBe(before);
  });

  it('refuses a subscription to a plain http remote server', async () => {
    const t = await kbWorkspace({ fake: { version: '2.0.0' } });
    await t.kb.create();
    const error = await failure(t.kb.subscribe('http://kb.example.org', kbs('hall')));
    expect(error.message).toContain('plain http');
    expect(await toml(t)).not.toContain('upstreams');
  });

  it('refuses to subscribe without a local folder or a new enough acadus-kb', async () => {
    const old = await kbWorkspace({ fake: { version: '1.1.0' } });
    await old.kb.create();
    expect(
      (await failure(old.kb.subscribe('https://kb.example.org', kbs('hall')))).message,
    ).toContain('2.0.0');

    const t = await kbWorkspace({ fake: { version: '2.0.0' } });
    await useConnection(t, 'command');
    await t.settings.update('acadus.knowledgeBase.command', await t.fake.via(), 'workspace');
    // A command connection has no folder to edit.
    expect((await failure(t.kb.subscribe('https://kb.example.org', kbs('hall')))).message).toContain(
      'no local folder',
    );
  });

  it('keeps comments and unrelated tables when it edits the file', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();
    const root = path.join(t.root, 'literature');
    await writeFile(
      path.join(root, 'acadus-kb.toml'),
      '# mine\r\n[kb]\r\nname = "x"  # n\r\n\r\n[federation]\r\nupstreams_max_mb = 200\r\n',
    );
    await t.kb.subscribe(server.url, kbs('hall'));
    const text = await toml(t);
    expect(
      text.startsWith(
        '# mine\r\n[kb]\r\nname = "x"  # n\r\n\r\n[federation]\r\nupstreams_max_mb = 200\r\n',
      ),
    ).toBe(true);
    await t.kb.unsubscribe(['hall']);
    expect(await toml(t)).toBe(
      '# mine\r\n[kb]\r\nname = "x"  # n\r\n\r\n[federation]\r\nupstreams_max_mb = 200\r\n',
    );
  });

  it('needs a sign-in for the server a subscription comes from before it pulls', async () => {
    const t = await kbWorkspace({ fake: { version: '2.0.0' } });
    await t.kb.create();
    await writeFile(
      path.join(t.root, 'literature', 'acadus-kb.toml'),
      '[kb]\nname = "x"\n\n[[upstreams]]\nname = "hall"\nurl = "https://kb.example.org/kb/hall"\ntoken_env = "ACADUS_PAT_KB_EXAMPLE_ORG"\n',
    );

    const error = await failure(t.kb.pull());

    expect(error.message).toContain(
      "not signed in to https://kb.example.org, which 'hall' comes from",
    );
    expect((await t.fake.calls()).some((c) => c.includes('pull'))).toBe(false);
  });

  it('explains how to subscribe when there are no subscriptions, and names the ones there are', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();
    expect((await failure(t.kb.pull())).message).toBe(
      'This knowledge base has no subscriptions. Subscribe to shared knowledge bases with the command "Acadus: Update Knowledge Base Subscriptions".',
    );
    await t.kb.subscribe(server.url, kbs('hall', 'research-commons'));
    expect((await failure(t.kb.pull('nope'))).message).toBe(
      "No subscription named 'nope'. Subscribed: hall, research-commons.",
    );
  });

  it('pulls one subscription by name', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();
    await t.kb.subscribe(server.url, kbs('hall', 'research-commons'));
    const { pulls } = await t.kb.pull('hall');
    expect(pulls.map((p) => p.name)).toEqual(['hall']);
    expect((await t.fake.calls()).at(-1)?.slice(-2)).toEqual(['pull', 'hall']);
  });

  it('only passes a token for a server the user signed in to', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();
    await writeFile(
      path.join(t.root, 'literature', 'acadus-kb.toml'),
      '[kb]\nname = "x"\n' +
        `\n[[upstreams]]\nname = "mine"\nurl = "${server.url}/kb/hall"\ntoken_env = "MINE"\n` +
        '\n[[upstreams]]\nname = "theirs"\nurl = "https://evil.example.org/kb/hall"\ntoken_env = "THEIRS"\n' +
        '\n[[upstreams]]\nname = "folder"\npath = "../x"\ntoken_env = "FOLDER"\n' +
        '\n[[upstreams]]\nname = "plain"\nurl = "http://kb.example.org/kb/hall"\ntoken_env = "PLAIN"\n',
    );
    await accounts(t).signedIn('http://kb.example.org', 'a@b.test');
    await accounts(t).storePat('http://kb.example.org', 'plain-token');

    expect(await t.kb.tokenEnvironment()).toEqual({ MINE: FAKE_KB_TOKEN });
  });

  it('keeps a stored token apart per server address and shares it between folders', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();
    await t.kb.subscribe(server.url, kbs('hall'));
    const envFirst = await t.kb.tokenEnvironment();
    // A second personal knowledge base in the same project (another folder, linked).
    const second = await tempDir('second-kb-');
    await writeFile(path.join(second, 'acadus-kb.toml'), '[kb]\nname = "Second"\n');
    await t.kb.link(second);
    expect(await t.kb.upstreams()).toEqual([]);
    await t.kb.subscribe(server.url, kbs('hall', 'research-commons'));
    const envSecond = await t.kb.tokenEnvironment();
    await t.kb.pull();

    expect(envFirst).toEqual({ [KbServers.tokenEnv(server.url)]: FAKE_KB_TOKEN });
    expect(envSecond).toEqual(envFirst);
    expect(accounts(t).all()).toHaveLength(1);
    expect(
      (await t.fake.environments()).filter((e) => Object.values(e).includes(FAKE_KB_TOKEN)),
    ).toHaveLength(1);
    expect(JSON.stringify(await t.fake.calls())).not.toContain(FAKE_KB_TOKEN);
    expect(
      KbUpstreams.parse(await readFile(path.join(second, 'acadus-kb.toml'), 'utf8')).map(
        (u) => u.name,
      ),
    ).toEqual(['hall', 'research-commons']);
  });
});

describe('sign-in state', () => {
  it('flags an expired or revoked token and keeps it', async () => {
    const server = await fakeServer([]);
    const t = await kbWorkspace({ fake: { version: '2.0.0' } });
    await accounts(t).storePat(server.url, 'acadus_pat_0000000000aa_expired');
    await accounts(t).signedIn(server.url, 'alice@example.org');
    const session = t.workspace.get(KbServerSessionKey);

    const error = await failure(session.me(server.url));

    expect(error.message).toContain('expired or been revoked');
    expect(error.message).toContain('My tokens');
    expect(accounts(t).isRejected(server.url)).toBe(true);
    // The stored token stays until the user replaces it.
    expect(await accounts(t).resolvePat(server.url)).toBe('acadus_pat_0000000000aa_expired');
    expect(await t.kb.hostedKbs()).toEqual([]);
  });

  it('clears the rejected flag when a new token works', async () => {
    const server = await fakeServer(['acadus_pat_1111111111bb_fresh']);
    const t = await kbWorkspace({ fake: { version: '2.0.0' } });
    await accounts(t).storePat(server.url, 'acadus_pat_0000000000aa_expired');
    await accounts(t).markRejected(server.url);
    expect(accounts(t).isRejected(server.url)).toBe(true);

    await accounts(t).storePat(server.url, 'acadus_pat_1111111111bb_fresh');
    const me = await t.workspace.get(KbServerSessionKey).me(server.url);

    expect(me.email).toBe('alice@example.org');
    expect(accounts(t).isRejected(server.url)).toBe(false);
    expect(accounts(t).entry(server.url)?.email).toBe('alice@example.org');
  });

  it('does not take a server that is down for a rejected token', async () => {
    const port = await new Promise<number>((resolve) => {
      const s = net.createServer();
      s.listen(0, '127.0.0.1', () => {
        const p = (s.address() as net.AddressInfo).port;
        s.close(() => resolve(p));
      });
    });
    const url = `http://127.0.0.1:${port}`;
    const t = await kbWorkspace({ fake: { version: '2.0.0' } });
    await accounts(t).storePat(url, FAKE_KB_TOKEN);
    await accounts(t).signedIn(url, 'alice@example.org');

    const error = await failure(t.workspace.get(KbServerSessionKey).me(url));

    expect(error.message.startsWith(`Could not reach ${url}`)).toBe(true);
    expect(accounts(t).isRejected(url)).toBe(false);
  });

  it('says how to sign in when no token is stored', async () => {
    const t = await kbWorkspace();
    const error = await failure(
      t.workspace.get(KbServerSessionKey).requirePat('https://kb.example.org'),
    );
    expect(error.message).toBe(
      'You are not signed in to https://kb.example.org. Enter an access token with the command "Acadus: Sign In to Knowledge Base Server".',
    );
  });

  it('stores one token per normalised address and removes it on sign out', async () => {
    const t = await kbWorkspace();
    const a = accounts(t);
    await a.storePat('https://kb.example.org/', '  tok  ');
    expect(await a.resolvePat('https://kb.example.org')).toBe('tok');
    expect(t.platform.secrets.keys()).toEqual(['acadus.kb.pat:https://kb.example.org']);
    await a.remember('https://kb.example.org/', true);
    await a.signedIn('https://kb.example.org', 'me@x.test');
    await a.remember('https://kb.example.org', false);
    expect(a.entry('https://kb.example.org/')?.email).toBe('me@x.test');
    await a.remember('https://kb.example.org', true);
    expect(a.entry('https://kb.example.org')).toMatchObject({ email: '', rejected: false });
    await a.storePat('https://kb.example.org', undefined);
    await a.forget('https://kb.example.org');
    expect(await a.resolvePat('https://kb.example.org')).toBeUndefined();
    expect(a.all()).toEqual([]);
    // An address that does not normalise stores nothing.
    await a.storePat('nonsense', 'x');
    expect(t.platform.secrets.keys()).toEqual([]);
  });

  it('records the time of the check', async () => {
    const t = await kbWorkspace();
    const before = Date.now();
    await accounts(t).signedIn('https://kb.example.org', 'a@b.test');
    const checked = Date.parse(accounts(t).entry('https://kb.example.org')?.checkedAt ?? '');
    expect(checked).toBeGreaterThanOrEqual(before);
    expect(checked).toBeLessThanOrEqual(Date.now());
  });
});

describe('pull outcomes', () => {
  it('flags the server when it refuses a pull, and the next good pull clears it', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();
    await t.kb.subscribe(server.url, kbs('hall'));

    await t.fake.pullMode('stale401');
    const refused = await t.kb.pull();
    expect(refused.result.ok).toBe(false);
    expect(refused.pulls.at(0)?.status).toBe('stale');
    expect(accounts(t).isRejected(server.url)).toBe(true);
    expect(await accounts(t).resolvePat(server.url)).toBe(FAKE_KB_TOKEN);

    await t.fake.pullMode('ok');
    expect((await t.kb.pull('hall')).result.ok).toBe(true);
    expect(accounts(t).isRejected(server.url)).toBe(false);
  });

  it('does not take an offline pull for a rejection', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();
    await t.kb.subscribe(server.url, kbs('hall'));

    await t.fake.pullMode('offline');
    const { result, pulls } = await t.kb.pull();

    expect(result.ok).toBe(false);
    expect(pulls.at(0)?.status).toBe('offline');
    expect(accounts(t).isRejected(server.url)).toBe(false);
  });

  it('leaves a rejection alone while the pull stays offline', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();
    await t.kb.subscribe(server.url, kbs('hall'));
    await accounts(t).markRejected(server.url);
    await t.fake.pullMode('offline');
    await t.kb.pull();
    expect(accounts(t).isRejected(server.url)).toBe(true);
  });
});

describe('command connection', () => {
  async function commandWorkspace(): Promise<KbTestWorkspace> {
    const t = await kbWorkspace({ fake: { version: '1.1.0' } });
    const via = await t.fake.via();
    await useConnection(t, 'command');
    await t.settings.update('acadus.knowledgeBase.command', `"${via}"`, 'workspace');
    await t.settings.update('acadus.knowledgeBase.remoteRoot', '/kb', 'workspace');
    return t;
  }

  it('runs the CLI through its prefix', async () => {
    const t = await commandWorkspace();
    const via = await t.fake.via();

    const status = await t.kb.status();
    const plan = await t.kb.planSync();

    expect(status.present).toBe(true);
    expect(status.connection.kind).toBe('command');
    expect((await t.kb.tool()).version).toBe('1.1.0');
    expect((await t.kb.tool()).prefix).toEqual([via]);
    expect(plan.papers).toBe(2);
    expect((await t.fake.viaCalls()).at(-1)).toBe('acadus-kb --kb /kb -q sync --plan');
    expect((await t.fake.calls()).at(-1)).toEqual(['--kb', '/kb', '-q', 'sync', '--plan']);
    expect((await t.kb.probe()).ok).toBe(true);
    expect((await t.fake.viaCalls()).at(-1)).toBe('acadus-kb --kb /kb -q kind show');
  });

  it('refuses what needs a folder or a file on this machine', async () => {
    const t = await commandWorkspace();
    const local = path.join(t.root, 'paper.pdf');
    await writeFile(local, '%PDF');

    expect((await failure(t.kb.add([local]))).message).toContain(
      'cannot read files from this machine',
    );
    expect((await failure(t.kb.planAdd(['paper.pdf']))).message).toContain(
      'cannot read files from this machine',
    );
    expect((await failure(t.kb.webServer())).message).toContain('no web UI');
    expect((await failure(t.kb.create())).message).toContain('command connection');
    expect((await failure(t.kb.link(t.root))).message).toContain('command connection');
    expect((await failure(t.kb.connectAgents())).message).toContain('docker');
    expect((await failure(t.kb.recordResult(local, 'supports', 'x', undefined))).message).toContain(
      'local folder',
    );
    expect((await t.fake.calls()).some((c) => c.includes('add'))).toBe(false);

    // DOIs and URLs are fine.
    const ok = await t.kb.add(['10.1000/xyz', 'https://arxiv.org/abs/1']);
    expect(ok.ok).toBe(true);
  });

  it('is not configured without a prefix', async () => {
    const t = await kbWorkspace();
    await useConnection(t, 'command');
    expect((await t.kb.status()).present).toBe(false);
    expect((await t.kb.tool()).problem()).toContain('is not installed');
    expect((await failure(t.kb.planSync())).message).toContain('is not installed');
  });

  it('sends no token through a prefix', async () => {
    const t = await commandWorkspace();
    await t.kb.planSync();
    expect((await t.fake.environments()).every((e) => Object.keys(e).length === 0)).toBe(true);
    expect(await t.kb.upstreams()).toEqual([]);
  });
});

describe('server connection', () => {
  async function serverWorkspace(
    server: FakeKbServer,
    token = FAKE_KB_TOKEN,
  ): Promise<KbTestWorkspace> {
    const t = await signedIn(server, {}, token);
    await useConnection(t, 'server');
    await t.settings.update('acadus.knowledgeBase.serverSlug', 'hall', 'workspace');
    return t;
  }

  it('needs no folder and opens the hosted knowledge base', async () => {
    const server = await fakeServer();
    const t = await serverWorkspace(server);

    const status = await t.kb.status();
    const hosted = t.kb.defaultHosted() as HostedKb;

    expect(status.present).toBe(true);
    expect(status.name).toBe('hall');
    expect(status.location).toBe(`${server.url}/kb/hall`);
    expect(status.connection.kind).toBe('server');
    expect(await t.kb.hostedKbs()).toEqual([hosted]);
    expect(hostedKbUrl(hosted)).toBe(`${server.url}/kb/hall`);
    expect(await t.kb.hostedAccess(hosted)).toBe(FAKE_KB_TOKEN);
    expect((await failure(t.kb.sync())).message).toContain('hosted on a server');
    expect((await failure(t.kb.link(t.root))).message).toContain('server connection');
    expect((await failure(t.kb.create())).message).toContain('server connection');
    expect(await t.kb.upstreams()).toEqual([]);
  });

  it('says so when the token cannot read the knowledge base', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    const error = await failure(
      t.kb.hostedAccess({ server: server.url, slug: 'secret-kb', name: 'secret-kb' }),
    );
    expect(error.message).toContain("Your token cannot read 'secret-kb'");
  });

  it('flags the server when it refuses the token of a hosted knowledge base', async () => {
    const server = await fakeServer([]);
    const t = await signedIn(server, {}, 'acadus_pat_0000000000aa_expired');
    const error = await failure(
      t.kb.hostedAccess({ server: server.url, slug: 'hall', name: 'hall' }),
    );
    expect(error.message).toContain('rejected the access token');
    expect(accounts(t).isRejected(server.url)).toBe(true);
  });

  it('needs a sign-in and an address that may carry a token', async () => {
    const t = await kbWorkspace({ fake: { version: '2.0.0' } });
    const error = await failure(
      t.kb.hostedAccess({ server: 'https://kb.example.org', slug: 'hall', name: 'hall' }),
    );
    expect(error.message).toContain('You are not signed in to https://kb.example.org');
    const plain = await failure(
      t.kb.hostedAccess({ server: 'http://kb.example.org', slug: 'hall', name: 'hall' }),
    );
    expect(plain.message).toContain('plain http');
  });

  it('lists the subscribed knowledge bases as openable, de-duplicated by address', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();
    await t.kb.subscribe(server.url, kbs('hall'));
    expect(await t.kb.hostedKbs()).toEqual([{ server: server.url, slug: 'hall', name: 'hall' }]);

    await writeFile(
      path.join(t.root, 'literature', 'acadus-kb.toml'),
      (await toml(t)) +
        `\n[[upstreams]]\nname = "again"\nurl = "${server.url}/kb/hall/"\n\n[[upstreams]]\nname = "lab"\npath = "../lab"\n`,
    );
    expect(await t.kb.hostedKbs()).toHaveLength(1);
  });

  it('puts the own hosted knowledge base first', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();
    await t.kb.subscribe(server.url, kbs('research-commons'));
    await useConnection(t, 'server');
    await t.settings.update('acadus.knowledgeBase.serverSlug', 'hall', 'workspace');
    // A server connection reads no upstreams of a folder, so only its own knowledge base is listed.
    expect((await t.kb.hostedKbs()).map((k) => k.slug)).toEqual(['hall']);
  });

  it('registers hosted agents with a variable name and not the token', async () => {
    const server = await fakeServer();
    const t = await serverWorkspace(server);
    const claude = await writeFakeCli(path.join(t.toolDir, 'claude-bin'), 'claude');
    await t.settings.update('acadus.agents.claudeCli.executablePath', claude.path, 'user');

    const steps = await t.kb.connectAgents();

    const env = KbServers.tokenEnv(server.url);
    const calls = (await claude.invocations()).map((c) => c.args);
    expect(calls).toEqual([
      ['mcp', 'remove', '--scope', 'local', 'acadus-kb'],
      [
        'mcp',
        'add',
        '--scope',
        'local',
        '--transport',
        'http',
        'acadus-kb',
        `${server.url}/kb/hall/mcp`,
        '--header',
        `Authorization: Bearer \${${env}}`,
      ],
    ]);
    expect((await claude.invocations())[0]?.cwd).toBe(t.root);
    expect(JSON.stringify(calls)).not.toContain(FAKE_KB_TOKEN);
    expect(steps.join('\n')).not.toContain(FAKE_KB_TOKEN);
    expect(steps).toEqual([
      `claude mcp add --scope local --transport http acadus-kb ${server.url}/kb/hall/mcp (the header names \${${env}}, not the token)`,
      `Set ${env} to your access token in the environment Claude Code starts in; Claude Code reads it when it connects.`,
    ]);
    expect(t.platform.state.get('acadus.kb.agentsConnected')).toEqual({
      path: t.root,
      version: '',
    });
    expect((await t.kb.status()).agentsConnected).toBe(true);
  });

  it('tells how to register by hand when Claude Code is not reachable', async () => {
    const server = await fakeServer();
    const t = await serverWorkspace(server);
    const claude = await writeFakeCli(path.join(t.toolDir, 'claude-bin'), 'claude', {
      exitCode: 1,
      stderr: 'no such server\n',
      body: "if (args[1] === 'remove') { process.exit(1); }",
    });
    await t.settings.update('acadus.agents.claudeCli.executablePath', claude.path, 'user');
    const error = await failure(t.kb.connectAgents());
    const env = KbServers.tokenEnv(server.url);
    expect(error.message).toBe(
      `Claude Code was not reachable, so the server was not registered. Once \`claude\` is on PATH, run: claude mcp add --scope local --transport http acadus-kb ${server.url}/kb/hall/mcp --header 'Authorization: Bearer $${env}'`,
    );
    expect(t.platform.state.get('acadus.kb.agentsConnected').path).toBe('');

    await t.settings.update(
      'acadus.agents.claudeCli.executablePath',
      path.join(t.toolDir, 'no-claude'),
      'user',
    );
    expect((await failure(t.kb.connectAgents())).message).toContain(
      'Claude Code was not reachable',
    );
  });

  it('needs a complete, usable server connection to connect agents', async () => {
    const t = await kbWorkspace({ fake: { version: '2.0.0' } });
    await useConnection(t, 'server');
    expect((await failure(t.kb.connectAgents())).message).toBe(
      "Set the server address and the knowledge base's slug in Settings first.",
    );
    await t.settings.update('acadus.knowledgeBase.serverUrl', 'http://kb.example.org', 'workspace');
    await t.settings.update('acadus.knowledgeBase.serverSlug', 'hall', 'workspace');
    expect((await failure(t.kb.connectAgents())).message).toContain('plain http');
  });

  it('keeps a trailing slash and whitespace out of the stored address', async () => {
    const t = await kbWorkspace();
    t.settings.setRaw('acadus.knowledgeBase.serverUrl', '  https://kb.example.org/  ', 'user');
    expect(t.kb.serverUrl()).toBe('https://kb.example.org');
    expect(t.kb.connection().serverUrl).toBe('https://kb.example.org');
    t.settings.setRaw('acadus.knowledgeBase.serverUrl', 'not a url', 'user');
    expect(t.kb.serverUrl()).toBeUndefined();
  });
});

describe('contribute', () => {
  it('says so when the installed acadus-kb has no contribute command', async () => {
    const server = await fakeServer();
    const t = await signedIn(server);
    await t.kb.create();

    expect(await t.kb.contributeSupported()).toBe(false);
    const error = await failure(t.kb.contribute('paper', 'x2024y-abc', 'hall', false));

    expect(error.message).toContain('does not have the `contribute` command');
    expect(error.message).toContain('2.0.0');
    expect(
      (await t.fake.calls()).some((c) => c.includes('contribute') && !c.includes('--help')),
    ).toBe(false);
  });

  it('runs the command with the token in the environment', async () => {
    const server = await fakeServer();
    const t = await signedIn(server, { fake: { version: '2.0.0', contribute: true } });
    await t.kb.create();
    await t.kb.subscribe(server.url, kbs('hall'));

    expect(await t.kb.contributeSupported()).toBe(true);
    const res = await t.kb.contribute('paper', 'x2024y-abc', 'hall', true);

    expect(res.ok).toBe(true);
    const call = (await t.fake.calls()).at(-1);
    expect(call?.slice(-6)).toEqual([
      'contribute',
      'paper',
      'x2024y-abc',
      '--to',
      'hall',
      '--team-notes',
    ]);
    expect((await t.fake.environments()).at(-1)).toEqual({
      [KbServers.tokenEnv(server.url)]: FAKE_KB_TOKEN,
    });
    expect(JSON.stringify(await t.fake.calls())).not.toContain(FAKE_KB_TOKEN);

    // Team notes are for papers only.
    await t.kb.contribute('concept', 'trust', 'hall', true);
    expect((await t.fake.calls()).at(-1)).not.toContain('--team-notes');
  });

  it('checks its arguments', async () => {
    const server = await fakeServer();
    const t = await signedIn(server, { fake: { version: '2.0.0', contribute: true } });
    await t.kb.create();
    await t.kb.subscribe(server.url, kbs('hall'));

    expect((await failure(t.kb.contribute('mapping', 'x', 'hall', false))).message).toBe(
      "Contribute a 'paper' or a 'concept', not 'mapping'.",
    );
    expect((await failure(t.kb.contribute('paper', '  ', 'hall', false))).message).toBe(
      'Pass the id of the paper to contribute.',
    );
    expect((await failure(t.kb.contribute('paper', 'x', 'other', false))).message).toBe(
      "This knowledge base does not subscribe to 'other'. Subscribed: hall.",
    );
  });

  it('says "none" when nothing is subscribed', async () => {
    const t = await kbWorkspace({ fake: { version: '2.0.0', contribute: true } });
    await t.kb.create();
    expect((await failure(t.kb.contribute('paper', 'x', 'hall', false))).message).toBe(
      "This knowledge base does not subscribe to 'hall'. Subscribed: none.",
    );
  });

  it('flags the server when contributing meets a 401', async () => {
    const server = await fakeServer();
    const t = await signedIn(server, { fake: { version: '2.0.0', contribute: true } });
    await t.kb.create();
    await t.kb.subscribe(server.url, kbs('hall'));
    const refusing = await writeFakeCli(path.join(t.toolDir, 'r'), 'acadus-kb', {
      body: `if (args[0] === '--version') { process.stdout.write('acadus-kb 2.0.0\\n'); process.exit(0); } if (args[1] === '--help') process.exit(0);`,
      stdout: '{"status": "failure", "reason": "server answered 401"}\n',
      exitCode: 1,
    });
    t.settings.setRaw('acadus.knowledgeBase.executablePath', refusing.path, 'user');
    const res = await t.kb.contribute('paper', 'x', 'hall', false);
    expect(res.ok).toBe(false);
    expect(accounts(t).isRejected(server.url)).toBe(true);
  });
});

describe('probes', () => {
  it('asks for the help of a command once per executable', async () => {
    const server = await fakeServer();
    const t = await signedIn(server, { fake: { version: '2.0.0', contribute: true } });
    await t.kb.contributeSupported();
    await t.kb.contributeSupported();
    expect((await t.fake.calls()).filter((c) => c[0] === 'contribute')).toHaveLength(1);
  });

  it('finds out whether the MCP server has a read-only mode and whether sessions take a seed', async () => {
    const plain = await kbWorkspace();
    expect(await plain.kb.mcpReadOnlySupported()).toBe(false);
    expect(await plain.kb.sessionSeedSupported()).toBe(false);
    const rich = await kbWorkspace({ fake: { readOnlyMcp: true, sessionSeed: true } });
    expect(await rich.kb.mcpReadOnlySupported()).toBe(true);
    expect(await rich.kb.sessionSeedSupported()).toBe(true);
    const none = await kbWorkspace();
    none.settings.setRaw(
      'acadus.knowledgeBase.executablePath',
      path.join(none.toolDir, 'nowhere'),
      'user',
    );
    expect(await none.kb.mcpReadOnlySupported()).toBe(false);
  });
});

describe('hostile input', () => {
  it('survives a knowledge base folder with a subscription file it cannot parse', async () => {
    const t = await kbWorkspace({ fake: { version: '2.0.0' } });
    await mkdir(path.join(t.root, 'literature'), { recursive: true });
    await writeFile(path.join(t.root, 'literature', 'acadus-kb.toml'), '[[upstreams]\nname = ');
    expect(await t.kb.upstreams()).toEqual([]);
    expect((await t.kb.status()).present).toBe(true);
  });

  it('refuses a fake that answers garbage instead of throwing', async () => {
    const t = await kbWorkspace();
    await mkdir(path.join(t.root, 'literature'), { recursive: true });
    await writeFile(path.join(t.root, 'literature', 'acadus-kb.toml'), '[kb]\nname = "x"\n');
    const garbage = await writeFakeCli(path.join(t.toolDir, 'g'), 'acadus-kb', {
      body: `if (args[0] === '--version') { process.stdout.write('acadus-kb 1.1.0\\n'); process.exit(0); }`,
      stdout: 'this is not json\n',
    });
    t.settings.setRaw('acadus.knowledgeBase.executablePath', garbage.path, 'user');
    const plan = await t.kb.planSync();
    expect(plan).toEqual({ papers: 0, cards: 0, estimatedCostUsd: 0, raw: undefined });
  });

  it('uses the FakeAcadusKb of another directory when the setting changes', async () => {
    const t = await kbWorkspace({ fake: { version: '1.1.0' } });
    expect((await t.kb.tool()).version).toBe('1.1.0');
    const newer = await FakeAcadusKb.create(path.join(t.toolDir, 'newer'), { version: '2.1.0' });
    t.settings.setRaw('acadus.knowledgeBase.executablePath', newer.executable, 'user');
    expect((await t.kb.tool()).version).toBe('2.1.0');
  });
});
