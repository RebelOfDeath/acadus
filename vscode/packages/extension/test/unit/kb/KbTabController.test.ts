import { afterEach, describe, expect, it } from 'vitest';
import { FakeKbServer, FAKE_KB_TOKEN } from '@acadus/core/testing';
import {
  KB_INSTALL_COMMAND,
  KbServerAccountsKey,
  KnowledgeBaseServiceKey,
  toDisposable,
} from '@acadus/core';
import type { KbTabState } from '@acadus/webview-ui/kbtab/protocol';
import { KbTabController, type KbTabPorts } from '../../../src/kb/KbTabController';
import {
  controllerEnvironment,
  FakeWebview,
  kbWorkspace,
  type KbTestWorkspace,
  waitUntil,
} from './support';

const disposables: { dispose(): void }[] = [];
const servers: FakeKbServer[] = [];
afterEach(async () => {
  for (const item of disposables.splice(0)) item.dispose();
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

interface Rig {
  t: KbTestWorkspace;
  webview: FakeWebview;
  controller: KbTabController;
  titles: string[];
  origins: (string | undefined)[];
  opened: string[];
  copied: string[];
  commands: { id: string; args: unknown[] }[];
  theme: { current: 'light' | 'dark' };
  fireTheme(): void;
  state(): KbTabState;
}

async function rig(
  t: KbTestWorkspace,
  options: {
    hosted?: { server: string; slug: string; name: string };
    route?: string;
    external?: (url: string) => string;
    commandResults?: Record<string, unknown>;
  } = {},
): Promise<Rig> {
  t.prompts.lenient();
  const webview = new FakeWebview();
  const titles: string[] = [];
  const origins: (string | undefined)[] = [];
  const opened: string[] = [];
  const copied: string[] = [];
  const commands: { id: string; args: unknown[] }[] = [];
  const theme = { current: 'dark' as 'light' | 'dark' };
  const themeListeners = new Set<() => void>();
  const ports: KbTabPorts = {
    asExternalUri: (url) => Promise.resolve(options.external ? options.external(url) : url),
    openExternal: (url) => Promise.resolve(void opened.push(url)),
    theme: () => theme.current,
    onDidChangeTheme: (listener) => {
      themeListeners.add(listener);
      return toDisposable(() => themeListeners.delete(listener));
    },
    setTitle: (title) => void titles.push(title),
    setFrameOrigin: (origin) => void origins.push(origin),
    copyToClipboard: (text) => void copied.push(text),
    runCommand: (id, ...args) => {
      commands.push({ id, args });
      return Promise.resolve(options.commandResults?.[id]);
    },
  };
  const controller = new KbTabController(webview, controllerEnvironment(), {
    workspace: t.workspace,
    hosted: options.hosted,
    route: options.route ?? '',
    ports,
  }).start();
  disposables.push(controller);
  return {
    t,
    webview,
    controller,
    titles,
    origins,
    opened,
    copied,
    commands,
    theme,
    fireTheme: () => themeListeners.forEach((l) => l()),
    state: () => controller.tabState,
  };
}

async function present(): Promise<KbTestWorkspace> {
  const t = await kbWorkspace();
  await t.kb.create();
  return t;
}

async function ready(r: Rig): Promise<Extract<KbTabState, { phase: 'ready' }>> {
  await waitUntil(() => r.state().phase === 'ready' || r.state().phase === 'failed');
  await waitUntil(() => r.state().phase === 'ready', 15_000).catch(() => undefined);
  const state = r.state();
  if (state.phase !== 'ready') throw new Error(`not ready: ${JSON.stringify(state)}`);
  return state;
}

describe('the knowledge base tab of a local knowledge base', () => {
  it('starts the server, sets the title, and hands the page a proxied address with the theme and route', async () => {
    const t = await present();
    const r = await rig(t, { route: 'paper/lovelace2024' });
    expect(r.state()).toMatchObject({ phase: 'starting' });
    r.webview.notify('ready');
    const state = await ready(r);

    expect(state.hosted).toBe(false);
    expect(state.src).toMatch(
      /^http:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9_-]+\/\?acadus-theme=dark#\/paper\/lovelace2024$/,
    );
    expect(r.titles.at(-1)).toMatch(/^Knowledge Base/);
    expect(r.origins).toEqual([state.origin]);
    await waitUntil(() => r.webview.events('state').length > 0);
    expect(r.webview.last('theme')).toEqual({ theme: 'dark' });
    // The proxy adds the server's token: the web server answers /healthz through it.
    const response = await fetch(`${state.src.split('?')[0]}healthz`);
    expect(response.status).toBe(200);
    // Nothing without the proxy's own token.
    expect((await fetch(`${state.origin}/healthz`)).status).toBe(403);
  });

  it('remembers where the page is and opens at that route after a reload', async () => {
    const t = await present();
    const r = await rig(t);
    r.webview.notify('ready');
    await ready(r);
    r.webview.notify('location', { hash: '#/x/ideation/idea/idea-a-abcdef' });
    expect(r.controller.currentRoute).toBe('x/ideation/idea/idea-a-abcdef');
    await r.controller.reload();
    const state = r.state();
    expect(state.phase).toBe('ready');
    expect(state.phase === 'ready' && state.generation).toBe(2);
  });

  it('moves the open page to a route without loading it again', async () => {
    const t = await present();
    const r = await rig(t);
    r.webview.notify('ready');
    const before = await ready(r);
    r.controller.navigate('#/concept/trust');
    await waitUntil(() => r.webview.events('route').length === 1);
    expect(r.webview.last('route')).toEqual({ route: 'concept/trust' });
    expect(r.state()).toEqual(before);
  });

  it('sends a changed theme to the page', async () => {
    const t = await present();
    const r = await rig(t);
    r.webview.notify('ready');
    await ready(r);
    r.theme.current = 'light';
    r.fireTheme();
    await waitUntil(() => (r.webview.last('theme') as { theme: string }).theme === 'light');
  });

  it('opens a link that leaves the knowledge base in the system browser, and nothing else', async () => {
    const t = await present();
    const r = await rig(t);
    r.webview.notify('ready');
    await ready(r);
    r.webview.notify('openExternal', { url: 'https://example.org/paper.pdf' });
    r.webview.notify('openExternal', { url: 'javascript:alert(1)' });
    r.webview.notify('openExternal', { url: 'file:///etc/passwd' });
    r.webview.notify('openExternal', { url: 42 });
    expect(r.opened).toEqual(['https://example.org/paper.pdf']);
  });

  it('opens the login address of the local server in the browser', async () => {
    const t = await present();
    const r = await rig(t);
    r.webview.notify('ready');
    await ready(r);
    r.webview.notify('toolbar', { id: 'openInBrowser' });
    await waitUntil(() => r.opened.length === 1);
    expect(r.opened[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?token=/);
  });

  it('restarts the web server on Reload when it died', async () => {
    const t = await present();
    const r = await rig(t);
    r.webview.notify('ready');
    const first = await ready(r);
    await t.kb.releaseWebServer();
    await waitUntil(async () => {
      try {
        return (await fetch(`${first.src.split('?')[0]}healthz`)).status !== 200;
      } catch {
        return true;
      }
    });
    r.webview.notify('toolbar', { id: 'reload' });
    await waitUntil(() => {
      const s = r.state();
      return s.phase === 'ready' && s.generation > first.generation;
    });
    const second = r.state() as Extract<KbTabState, { phase: 'ready' }>;
    // The same proxy address, now in front of the new server.
    expect(second.origin).toBe(first.origin);
    expect((await fetch(`${second.src.split('?')[0]}healthz`)).status).toBe(200);
  });

  it('stops the proxy and gives up the server when the tab is closed', async () => {
    const t = await present();
    const r = await rig(t);
    r.webview.notify('ready');
    const state = await ready(r);
    const server = await t.kb.webServer();
    r.controller.dispose();
    await waitUntil(async () => {
      try {
        await fetch(`${state.src.split('?')[0]}healthz`);
        return false;
      } catch {
        return true;
      }
    });
    await waitUntil(() => !server.isAlive, 10_000);
    expect(server.isAlive).toBe(false);
  });

  it('accepts the host of a forwarded address, and uses it for the page', async () => {
    const t = await present();
    let proxyOrigin = '';
    const r = await rig(t, {
      external: (url) => {
        proxyOrigin = url;
        return 'https://forward-1234.app.github.dev';
      },
    });
    r.webview.notify('ready');
    const state = await ready(r);
    expect(state.origin).toBe('https://forward-1234.app.github.dev');
    expect(state.src).toMatch(
      /^https:\/\/forward-1234\.app\.github\.dev\/[A-Za-z0-9_-]+\/\?acadus-theme=dark#\/$/,
    );
    const port = new URL(proxyOrigin).port;
    const token = new URL(state.src).pathname.split('/')[1];
    const asHost = async (host: string) => {
      const http = await import('node:http');
      return await new Promise<number>((resolve, reject) => {
        const req = http.request(
          { host: '127.0.0.1', port: Number(port), path: `/${token}/healthz`, headers: { host } },
          (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          },
        );
        req.on('error', reject);
        req.end();
      });
    };
    expect(await asHost('forward-1234.app.github.dev')).toBe(200);
    expect(await asHost('evil.example')).toBe(403);
  });
});

describe('the failure screen of the knowledge base tab', () => {
  it('offers the install command when acadus-kb is missing, and starts after a retry once it is found', async () => {
    const t = await present();
    const good = t.fake.executable;
    await t.settings.update(
      'acadus.knowledgeBase.executablePath',
      '/nonexistent/acadus-kb',
      'user',
    );
    const r = await rig(t);
    r.webview.notify('ready');
    await waitUntil(() => r.state().phase === 'failed');
    const failed = r.state() as Extract<KbTabState, { phase: 'failed' }>;
    expect(failed.title).toBe('acadus-kb is not installed');
    expect(failed.message).toContain('acadus-kb is not installed');
    expect(failed.actions.map((a) => a.id)).toEqual(['copyInstall', 'openSettings', 'retry']);

    r.webview.notify('action', { id: 'copyInstall' });
    await waitUntil(() => r.copied.length === 1);
    expect(r.copied[0]).toBe(KB_INSTALL_COMMAND);

    r.webview.notify('action', { id: 'openSettings' });
    await waitUntil(() => r.commands.length === 1);
    expect(r.commands[0]).toEqual({ id: 'acadus.openSettings', args: ['acadus.knowledgeBase'] });

    await t.settings.update('acadus.knowledgeBase.executablePath', good, 'user');
    r.webview.notify('action', { id: 'retry' });
    await ready(r);
  });

  it('says why an acadus-kb that is too old cannot be used', async () => {
    const t = await kbWorkspace({ fake: { version: '1.0.0' } });
    await t.kb.create().catch(() => undefined);
    const r = await rig(t);
    await waitUntil(() => r.state().phase === 'failed');
    const failed = r.state() as Extract<KbTabState, { phase: 'failed' }>;
    expect(failed.message).toContain('too old');
    expect(failed.actions.map((a) => a.id)).toContain('retry');
  });

  it('keeps the tab open with a Retry when the folder holds no knowledge base', async () => {
    const t = await kbWorkspace();
    const r = await rig(t);
    await waitUntil(() => r.state().phase === 'failed');
    const failed = r.state() as Extract<KbTabState, { phase: 'failed' }>;
    expect(failed.title).toBe('The knowledge base did not start');
    expect(failed.actions[0]?.id).toBe('retry');
  });
});

describe('the knowledge base tab of a hosted knowledge base', () => {
  async function hostedRig(token: string | undefined, serverTokens = [FAKE_KB_TOKEN]) {
    const server = await FakeKbServer.start({ tokens: serverTokens });
    servers.push(server);
    const t = await kbWorkspace({ fake: { version: '2.0.0' } });
    if (token !== undefined) await t.workspace.get(KbServerAccountsKey).storePat(server.url, token);
    const hosted = { server: server.url, slug: 'hall', name: 'HALL' };
    return { server, t, hosted };
  }

  it('adds the bearer token to the requests of the proxy for the server, and shows the name as the title', async () => {
    const { server, t, hosted } = await hostedRig(FAKE_KB_TOKEN);
    const r = await rig(t, { hosted });
    r.webview.notify('ready');
    const state = await ready(r);

    expect(state.hosted).toBe(true);
    expect(r.titles.at(-1)).toBe('Knowledge Base: HALL');
    await fetch(`${state.src.split('?')[0]}api/ping`);
    expect(server.requests.at(-1)).toBe(`/kb/hall/api/ping Bearer ${FAKE_KB_TOKEN}`);
    // The tab never started a local web server for it.
    expect(r.controller.browserUrl()).toBe(`${server.url}/kb/hall/`);
  });

  it('shows the sign-in screen when the server rejects the token, and starts after signing in', async () => {
    const { t, hosted } = await hostedRig('acadus_pat_wrong_wrongwrongwrong');
    const r = await rig(t, { hosted, commandResults: { 'acadus.knowledgeBase.signIn': false } });
    await waitUntil(() => r.state().phase === 'failed');
    const failed = r.state() as Extract<KbTabState, { phase: 'failed' }>;
    expect(failed.title).toBe('The server rejected the access token');
    expect(failed.actions.map((a) => a.id)).toEqual(['signIn', 'retry']);
    expect(JSON.stringify(failed)).not.toContain('wrongwrong');

    // Signing in stores the right token; the tab starts again by itself.
    await t.workspace.get(KbServerAccountsKey).storePat(hosted.server, FAKE_KB_TOKEN);
    r.webview.notify('action', { id: 'retry' });
    await ready(r);
  });

  it('runs the sign-in command from the failure screen and retries when it signed in', async () => {
    const { t, hosted } = await hostedRig(undefined);
    const r = await rig(t, { hosted, commandResults: { 'acadus.knowledgeBase.signIn': true } });
    await waitUntil(() => r.state().phase === 'failed');
    expect((r.state() as Extract<KbTabState, { phase: 'failed' }>).title).toBe(
      'You are not signed in',
    );
    await t.workspace.get(KbServerAccountsKey).storePat(hosted.server, FAKE_KB_TOKEN);
    r.webview.notify('action', { id: 'signIn' });
    await ready(r);
    expect(r.commands.map((c) => c.id)).toContain('acadus.knowledgeBase.signIn');
  });

  it('closing a hosted tab does not give up the lease on the local web server', async () => {
    const { t, hosted } = await hostedRig(FAKE_KB_TOKEN);
    await t.kb.create();
    const local = await t.kb.webServer();
    const r = await rig(t, { hosted });
    await ready(r);
    r.controller.dispose();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(local.isAlive).toBe(true);
    await t.workspace.get(KnowledgeBaseServiceKey).releaseWebServer();
  });
});

describe('the buttons of the tab act on the folder of the tab (KB-36)', () => {
  async function tabOf(t: KbTestWorkspace) {
    const executed: { id: string; args: readonly unknown[] }[] = [];
    const webview = new FakeWebview();
    const controller = new KbTabController(webview, controllerEnvironment(executed), {
      workspace: t.workspace,
      hosted: undefined,
      route: '',
      ports: {
        asExternalUri: (url) => Promise.resolve(url),
        openExternal: () => Promise.resolve(),
        theme: () => 'dark',
        onDidChangeTheme: () => toDisposable(() => undefined),
        setTitle: () => undefined,
        setFrameOrigin: () => undefined,
        copyToClipboard: () => undefined,
        runCommand: () => Promise.resolve(undefined),
      },
    }).start();
    disposables.push(controller);
    return { webview, executed };
  }

  it('give each of two folders its own root, so a window with several folders asks nothing', async () => {
    const a = await tabOf(await present());
    const b = await tabOf(await present());
    const rootOf = (n: { executed: { args: readonly unknown[] }[] }, i: number) =>
      (n.executed[i]?.args[0] as { workspace: string }).workspace;

    for (const tab of [a, b]) {
      await tab.webview.request(1, 'command', { id: 'acadus.knowledgeBase.sync', args: [] });
      await tab.webview.request(2, 'command', {
        id: 'acadus.implementation.planFromIdea',
        args: ['idea-trust-probe-l5hip2'],
      });
      await tab.webview.request(3, 'command', { id: 'acadus.trajectory.show', args: [] });
      await tab.webview.request(4, 'command', { id: 'acadus.openDocs', args: ['knowledge-base'] });
    }
    expect(rootOf(a, 0)).not.toBe(rootOf(b, 0));
    for (const tab of [a, b]) {
      const root = rootOf(tab, 0);
      expect(tab.executed[0]).toEqual({
        id: 'acadus.knowledgeBase.sync',
        args: [{ workspace: root }],
      });
      expect(tab.executed[1]).toEqual({
        id: 'acadus.implementation.planFromIdea',
        args: [{ workspace: root, ideaId: 'idea-trust-probe-l5hip2' }],
      });
      expect(tab.executed[2]).toEqual({
        id: 'acadus.trajectory.show',
        args: [{ workspace: root }],
      });
      // A command that is not about a knowledge base keeps its arguments.
      expect(tab.executed[3]).toEqual({ id: 'acadus.openDocs', args: ['knowledge-base'] });
    }
  });
});

describe('a connection that is not filled in shows its own failure screen (KB-37)', () => {
  it('says what is missing, not that acadus-kb is missing', async () => {
    const t = await present();
    await t.settings.update('acadus.knowledgeBase.connection', 'command', 'workspace');
    const r = await rig(t);
    await waitUntil(() => r.state().phase === 'failed');
    const failed = r.state() as Extract<KbTabState, { phase: 'failed' }>;
    expect(failed.message).toBe(
      'A command connection needs the command prefix, for example docker exec -i NAME.',
    );
    expect(failed.title).toBe('The knowledge base did not start');
    expect(failed.actions.map((a) => a.id)).toEqual(['retry', 'openSettings']);
  });
});
