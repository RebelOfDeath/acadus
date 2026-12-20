import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeKbServer, FAKE_KB_TOKEN } from '@acadus/core/testing';
import {
  KbServerAccountsKey,
  KbServerSessionKey,
  type KbServerKb,
  type NotifyOptions,
} from '@acadus/core';
import {
  knownServers,
  manageSubscriptions,
  refreshServerList,
  serverStatus,
  signInToServer,
  signOutOfServer,
  testServerConnection,
} from '../../../src/kb/accounts';
import { kbWorkspace, type KbTestWorkspace } from './support';

const servers: FakeKbServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function serverAndWorkspace(options: { tokens?: string[] } = {}) {
  const server = await FakeKbServer.start({ tokens: options.tokens ?? [FAKE_KB_TOKEN] });
  servers.push(server);
  const t = await kbWorkspace({ fake: { version: '2.0.0' } });
  await t.kb.create();
  return { server, t };
}

const accounts = (t: KbTestWorkspace) => t.workspace.get(KbServerAccountsKey);
const lastMessage = (t: KbTestWorkspace) =>
  (t.prompts.callsOf('notify').at(-1)?.args as NotifyOptions).message;
const toml = (t: KbTestWorkspace) =>
  readFile(path.join(t.root, 'literature', 'acadus-kb.toml'), 'utf8');

describe('signing in to a knowledge base server (ACT-108)', () => {
  it('asks for the address and the token, checks them, and reports the account and the count', async () => {
    const { server, t } = await serverAndWorkspace();
    t.prompts.willInput(`${server.url}/`).willInput(`  ${FAKE_KB_TOKEN}  `);

    expect(await signInToServer(t.workspace)).toBe(true);

    expect(lastMessage(t)).toBe(
      'Literature Knowledge Base: Signed in as alice@example.org; 2 knowledge base(s) readable.',
    );
    // The token went to the secret store trimmed, and the server is listed without it.
    expect(await accounts(t).resolvePat(server.url)).toBe(FAKE_KB_TOKEN);
    expect(accounts(t).entry(server.url)).toMatchObject({
      email: 'alice@example.org',
      rejected: false,
    });
    expect(JSON.stringify(accounts(t).all())).not.toContain(FAKE_KB_TOKEN);
    const prompt = t.prompts.callsOf('input')[1]?.args as { password: boolean };
    expect(prompt.password).toBe(true);
  });

  it('keeps nothing when the server rejects the token, and says so without the token', async () => {
    const { server, t } = await serverAndWorkspace();
    t.prompts.willInput(server.url).willInput('acadus_pat_wrong_wrongwrongwrong');

    expect(await signInToServer(t.workspace)).toBe(false);

    expect(lastMessage(t)).toContain('rejected the access token');
    expect(lastMessage(t)).not.toContain('wrongwrong');
    expect(await accounts(t).resolvePat(server.url)).toBeUndefined();
    expect(t.prompts.callsOf('notify').at(-1)?.args).toMatchObject({ level: 'error' });
  });

  it('refuses an address that cannot carry a token', async () => {
    const { t } = await serverAndWorkspace();
    t.prompts.willInput('http://kb.example.org');
    expect(await signInToServer(t.workspace)).toBe(false);
    const address = t.prompts.callsOf('input')[0]?.args as {
      validate: (value: string) => string | undefined;
    };
    expect(address.validate('http://kb.example.org')).toContain('must not travel over plain http');
    expect(address.validate('')).toContain("Enter the server's address");
    expect(lastMessage(t)).toContain('must not travel over plain http');
    expect(t.prompts.callsOf('input')).toHaveLength(1);
  });

  it('takes the only known server without asking, and lets the person choose among several', async () => {
    const { server, t } = await serverAndWorkspace();
    await accounts(t).signedIn(server.url, 'alice@example.org');
    t.prompts.willInput(undefined);
    await signInToServer(t.workspace);
    expect(t.prompts.callsOf('pick')).toHaveLength(0);
    expect((t.prompts.callsOf('input')[0]?.args as { title: string }).title).toBe(
      `Access token for ${server.url}`,
    );

    await accounts(t).signedIn('https://other.example.org', 'bob@example.org');
    t.prompts.willPick('https://other.example.org').willInput(undefined);
    await signInToServer(t.workspace);
    const items = t.prompts.callsOf('pick')[0]?.args as { label: string; description?: string }[];
    expect(items.map((item) => item.label)).toEqual([
      server.url,
      'https://other.example.org',
      'Another server…',
    ]);
    expect(items[0]?.description).toBe('Signed in as alice@example.org');
  });

  it('does not store a token that was typed empty, and stops when the person cancels', async () => {
    const { server, t } = await serverAndWorkspace();
    t.prompts.willInput(server.url).willInput(undefined);
    expect(await signInToServer(t.workspace)).toBe(false);
    expect(await accounts(t).resolvePat(server.url)).toBeUndefined();
    const prompt = t.prompts.callsOf('input')[1]?.args as {
      validate: (v: string) => string | undefined;
    };
    expect(prompt.validate('   ')).toBe('Enter the access token.');
  });

  it('reports an unreachable server', async () => {
    const t = await kbWorkspace({ fake: { version: '2.0.0' } });
    t.prompts.willInput('http://127.0.0.1:1').willInput(FAKE_KB_TOKEN);
    expect(await signInToServer(t.workspace)).toBe(false);
    expect(lastMessage(t)).toContain('Could not reach http://127.0.0.1:1');
  });
});

describe('signing out of a knowledge base server (ACT-108)', () => {
  it('removes the token and the list entry after a confirmation, and keeps the subscriptions', async () => {
    const { server, t } = await serverAndWorkspace();
    await accounts(t).storePat(server.url, FAKE_KB_TOKEN);
    await accounts(t).signedIn(server.url, 'alice@example.org');
    await writeFile(
      path.join(t.root, 'literature', 'acadus-kb.toml'),
      `[kb]\nname = "t"\n\n[[upstreams]]\nname = "hall"\nurl = "${server.url}/kb/hall"\n`,
    );
    t.prompts.willConfirm(true);

    expect(await signOutOfServer(t.workspace)).toBe(true);

    expect(await accounts(t).resolvePat(server.url)).toBeUndefined();
    expect(accounts(t).all()).toEqual([]);
    expect(await toml(t)).toContain('name = "hall"');
    expect(t.prompts.callsOf('confirm')[0]?.args).toMatchObject({ level: 'danger' });
  });

  it('changes nothing when the person says no, and says so when nobody is signed in', async () => {
    const { server, t } = await serverAndWorkspace();
    expect(await signOutOfServer(t.workspace)).toBe(false);
    expect(lastMessage(t)).toContain('not signed in to any knowledge base server');
    await accounts(t).storePat(server.url, FAKE_KB_TOKEN);
    await accounts(t).signedIn(server.url, 'alice@example.org');
    t.prompts.willConfirm(false);
    expect(await signOutOfServer(t.workspace)).toBe(false);
    expect(await accounts(t).resolvePat(server.url)).toBe(FAKE_KB_TOKEN);
  });
});

describe('the subscriptions of a knowledge base (ACT-108)', () => {
  async function signedIn() {
    const { server, t } = await serverAndWorkspace();
    await accounts(t).storePat(server.url, FAKE_KB_TOKEN);
    await accounts(t).signedIn(server.url, 'alice@example.org');
    await t.settings.update('acadus.knowledgeBase.serverUrl', server.url, 'workspace');
    return { server, t };
  }

  it('subscribes the checked knowledge bases and reports the counts', async () => {
    const { server, t } = await signedIn();
    t.prompts.willPickMany((items) => items.map((item) => item.value));

    expect(await manageSubscriptions(t.workspace)).toBe(true);

    const text = await toml(t);
    expect(text).toContain(`url = "${server.url}/kb/hall"`);
    expect(text).toContain(`url = "${server.url}/kb/research-commons"`);
    expect(lastMessage(t)).toBe(
      'Literature Knowledge Base: Subscribed to 2 knowledge base(s), unsubscribed from 0.',
    );
    const pick = t.prompts.callsOf('pickMany')[0]?.args as { label: string; picked: boolean }[];
    expect(pick.map((p) => p.picked)).toEqual([false, false]);
  });

  it('preselects what is subscribed, and unsubscribes what is unchecked', async () => {
    const { server, t } = await signedIn();
    t.prompts.willPickMany((items) => items.map((item) => item.value));
    await manageSubscriptions(t.workspace);
    t.prompts.willPickMany<KbServerKb>((items) =>
      items.filter((item) => item.value.slug === 'hall').map((i) => i.value),
    );

    await manageSubscriptions(t.workspace);

    const second = t.prompts.callsOf('pickMany')[1]?.args as { picked: boolean }[];
    expect(second.map((p) => p.picked)).toEqual([true, true]);
    const text = await toml(t);
    expect(text).toContain(`${server.url}/kb/hall`);
    expect(text).not.toContain('research-commons');
    expect(lastMessage(t)).toBe(
      'Literature Knowledge Base: Subscribed to 0 knowledge base(s), unsubscribed from 1.',
    );
  });

  it('changes nothing when the pick is dismissed, and reports a refused sign-in', async () => {
    const { t } = await signedIn();
    t.prompts.willPickMany(undefined);
    expect(await manageSubscriptions(t.workspace)).toBe(false);
    expect(await toml(t)).not.toContain('upstreams');

    await accounts(t).storePat(
      t.settings.get('acadus.knowledgeBase.serverUrl'),
      'acadus_pat_wrong_wrongwrongwrong',
    );
    expect(await manageSubscriptions(t.workspace)).toBe(false);
    expect(lastMessage(t)).toContain('rejected the access token');
  });

  it('undoes a subscription that acadus-kb will not read, and says why', async () => {
    const { server, t } = await serverAndWorkspace();
    const bad = await FakeKbServer.start({ kbs: [['reject-me', 'Reject me', 'reader']] });
    servers.push(bad);
    await accounts(t).storePat(bad.url, FAKE_KB_TOKEN);
    await t.settings.update('acadus.knowledgeBase.serverUrl', bad.url, 'workspace');
    t.prompts.willPickMany((items) => items.map((item) => item.value));
    expect(await manageSubscriptions(t.workspace)).toBe(false);
    expect(lastMessage(t)).toContain('did not accept the change');
    expect(await toml(t)).not.toContain('reject-me');
    void server;
  });
});

describe('the servers a sign-in can name', () => {
  it('are the one of the project, the signed-in ones and those of the subscriptions, once each', async () => {
    const { server, t } = await serverAndWorkspace();
    await t.settings.update('acadus.knowledgeBase.serverUrl', `${server.url}/`, 'workspace');
    await accounts(t).signedIn('https://other.example.org', 'bob@example.org');
    await writeFile(
      path.join(t.root, 'literature', 'acadus-kb.toml'),
      `[kb]\nname = "t"\n\n[[upstreams]]\nname = "a"\nurl = "${server.url}/kb/a"\n\n[[upstreams]]\nname = "b"\nurl = "https://third.example.org/kb/b"\n`,
    );
    expect(await knownServers(t.workspace)).toEqual([
      server.url,
      'https://other.example.org',
      'https://third.example.org',
    ]);
  });
});

describe('Test Connection and Refresh List (KB-38)', () => {
  async function stored(token = FAKE_KB_TOKEN) {
    const { server, t } = await serverAndWorkspace();
    await accounts(t).storePat(server.url, token);
    return { server, t };
  }

  it('checks the stored token without asking for one, and says who is signed in', async () => {
    const { server, t } = await stored();
    expect(await testServerConnection(t.workspace, server.url)).toBe(true);
    expect(lastMessage(t)).toBe(
      'Literature Knowledge Base: Signed in as alice@example.org; 2 knowledge base(s) readable.',
    );
    expect(t.prompts.callsOf('input')).toEqual([]);
    expect(accounts(t).entry(server.url)).toMatchObject({
      email: 'alice@example.org',
      rejected: false,
    });
  });

  it('says a server has no stored token, and checks nothing', async () => {
    const { server, t } = await serverAndWorkspace();
    expect(await testServerConnection(t.workspace, server.url)).toBe(false);
    expect(lastMessage(t)).toBe(
      `Literature Knowledge Base: No access token is stored for ${server.url}. Use Sign In to Knowledge Base Server.`,
    );
    expect(server.requests).toEqual([]);
  });

  it('marks a rejected token and says to enter a new one, with the status visible in the pickers', async () => {
    const { server, t } = await stored('acadus_pat_old_oldoldoldoldoldold');
    expect(await testServerConnection(t.workspace, server.url)).toBe(false);
    expect(lastMessage(t)).toBe(
      'Literature Knowledge Base: The server rejected the stored token (expired or revoked). Enter a new one with Sign In.',
    );
    expect(t.prompts.callsOf('notify').at(-1)?.args).toMatchObject({ level: 'warning' });
    expect(accounts(t).isRejected(server.url)).toBe(true);
    expect(JSON.stringify(t.prompts.callsOf('notify'))).not.toContain('oldold');

    await accounts(t).signedIn('https://other.example.org', 'bob@example.org');
    t.prompts.willPick(undefined);
    await testServerConnection(t.workspace);
    const items = t.prompts.callsOf('pick')[0]?.args as { label: string; description: string }[];
    expect(items.find((i) => i.label === server.url)?.description).toBe('Token rejected');
    expect(items.find((i) => i.label === 'https://other.example.org')?.description).toBe(
      'Signed in as bob@example.org',
    );
  });

  it('describes every state of a server in words', () => {
    expect(serverStatus(undefined, false)).toBe('Not signed in.');
    expect(serverStatus(undefined, true)).toBe('A token is stored and has not been checked yet.');
    expect(serverStatus({ url: 'u', email: 'a@b.c', rejected: false, checkedAt: '' }, true)).toBe(
      'Signed in as a@b.c.',
    );
    expect(
      serverStatus({ url: 'u', email: 'a@b.c', rejected: true, checkedAt: '' }, true),
    ).toContain('rejected the stored token');
  });

  it('says no server is known when nothing was ever signed in', async () => {
    const t = await kbWorkspace({ fake: { version: '2.0.0' } });
    expect(await testServerConnection(t.workspace)).toBe(false);
    expect(lastMessage(t)).toContain('No knowledge base server is known yet.');
    expect(await refreshServerList(t.workspace)).toBe(false);
  });

  it('Refresh List names the readable knowledge bases and marks the subscribed ones', async () => {
    const { server, t } = await stored();
    await t.workspace.get(KbServerSessionKey).verify(server.url, FAKE_KB_TOKEN);
    await t.settings.update('acadus.knowledgeBase.serverUrl', server.url, 'workspace');
    t.prompts.willPickMany((items) => items.slice(0, 1).map((item) => item.value));
    await manageSubscriptions(t.workspace);

    expect(await refreshServerList(t.workspace, server.url)).toBe(true);
    expect(lastMessage(t)).toBe(
      `Literature Knowledge Base: 2 knowledge base(s) readable on ${server.url}: hall (reader, subscribed), research-commons (contributor).`,
    );
  });

  it('Refresh List with a rejected token reports the server message, not the token', async () => {
    const { server, t } = await stored('acadus_pat_old_oldoldoldoldoldold');
    expect(await refreshServerList(t.workspace, server.url)).toBe(false);
    expect(lastMessage(t)).toContain('rejected the access token');
    expect(lastMessage(t)).not.toContain('oldold');
  });

  it('emits the change that updates the context keys after a sign-in or a sign-out', async () => {
    const { server, t } = await serverAndWorkspace();
    const before = t.platform.events.names.filter((n) => n === 'knowledgeBaseChanged').length;
    t.prompts.willInput(server.url).willInput(FAKE_KB_TOKEN);
    await signInToServer(t.workspace);
    t.prompts.willConfirm(true);
    await signOutOfServer(t.workspace, server.url);
    const after = t.platform.events.names.filter((n) => n === 'knowledgeBaseChanged').length;
    expect(after - before).toBe(2);
  });
});
