import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { registerConfigServices } from '../../src/config';
import { type InMemoryResources, createTestWorkspace, sourceResources } from '../../src/testing';
import { ImplementationKbKey } from '../../src/implementation';
import { IdeationServiceKey, registerIdeationServices } from '../../src/ideation';
import {
  KbServerAccountsKey,
  KbServerSessionKey,
  KnowledgeBaseError,
  KnowledgeBaseServiceKey,
  disposeSharedKbWebServers,
  registerKbServices,
  sharedKbWebServers,
} from '../../src/kb';
import {
  DiscussResultServiceKey,
  TrajectoryServiceKey,
  registerTrajectoryServices,
} from '../../src/trajectory';
import { kbWorkspace } from './support';

afterEach(async () => {
  await disposeSharedKbWebServers();
});

async function healthy(origin: string): Promise<boolean> {
  try {
    return (await fetch(`${origin}/healthz`, { signal: AbortSignal.timeout(2000) })).status === 200;
  } catch {
    return false;
  }
}

describe('the web server lease of a workspace', () => {
  it('is shared by two workspaces that use one knowledge base and ends with the last of them', async () => {
    const a = await kbWorkspace();
    const root = await a.kb.create();
    const b = await kbWorkspace({ fake: { version: '1.1.0' } });
    // The second workspace points at the same folder.
    await b.settings.update('acadus.knowledgeBase.externalPath', root, 'workspace');
    b.settings.setRaw('acadus.knowledgeBase.executablePath', a.fake.executable, 'user');

    const first = await a.kb.webServer();
    const second = await b.kb.webServer();

    expect(second).toBe(first);
    expect(await healthy(first.origin)).toBe(true);
    // The same workspace asking again takes no second lease.
    expect(await a.kb.webServer()).toBe(first);

    a.workspace.dispose();
    await a.kb.releaseWebServer();
    expect(first.isAlive).toBe(true);
    b.workspace.dispose();
    await b.kb.releaseWebServer();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(first.isAlive).toBe(false);
    expect(await healthy(first.origin)).toBe(false);
  });

  it('is given up when the workspace is disposed', async () => {
    const t = await kbWorkspace();
    await t.kb.create();
    const server = await t.kb.webServer();
    expect(server.isAlive).toBe(true);

    t.workspace.dispose();
    for (let i = 0; i < 100 && server.isAlive; i++) await new Promise((r) => setTimeout(r, 50));

    expect(server.isAlive).toBe(false);
    expect(sharedKbWebServers().running(await realKey(t.root))).toBeUndefined();
  });

  it('moves to the other knowledge base when the project is pointed at one', async () => {
    const t = await kbWorkspace();
    const first = await t.kb.create();
    const other = path.join(t.root, 'other-kb');
    await mkdir(other, { recursive: true });
    await writeFile(path.join(other, 'acadus-kb.toml'), '[kb]\nname = "o"\n');

    const serverOne = await t.kb.webServer();
    await t.kb.link(other);
    const serverTwo = await t.kb.webServer();

    expect(serverTwo).not.toBe(serverOne);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(serverOne.isAlive).toBe(false);
    expect(serverTwo.isAlive).toBe(true);
    expect(first).toBe(path.join(t.root, 'literature'));
  });

  it('refuses without a knowledge base and starts nothing', async () => {
    const t = await kbWorkspace();
    await expect(t.kb.webServer()).rejects.toBeInstanceOf(KnowledgeBaseError);
    await t.kb.releaseWebServer();
    expect(sharedKbWebServers()).toBeDefined();
  });
});

async function realKey(root: string): Promise<string> {
  const { realpath } = await import('node:fs/promises');
  return realpath(path.join(root, 'literature'));
}

describe('registerKbServices, registerTrajectoryServices and registerIdeationServices', () => {
  it('register every service of the area once, and building one starts no work', () => {
    const { workspace, platform } = createTestWorkspace({
      registrations: [
        registerConfigServices,
        registerKbServices,
        registerTrajectoryServices,
        registerIdeationServices,
      ],
    });
    for (const key of [
      KnowledgeBaseServiceKey,
      KbServerAccountsKey,
      KbServerSessionKey,
      ImplementationKbKey,
      TrajectoryServiceKey,
      DiscussResultServiceKey,
      IdeationServiceKey,
    ]) {
      expect(workspace.get(key as never)).toBe(workspace.get(key as never));
    }
    expect(platform.process.calls).toEqual([]);
  });

  it('refuse to be registered twice', () => {
    expect(() =>
      createTestWorkspace({ registrations: [registerKbServices, registerKbServices] }),
    ).toThrow(/already registered/);
  });

  it('compose with the config services: the knowledge base path comes from AcadusConfig', async () => {
    const { workspace } = createTestWorkspace({
      root: '/project',
      files: { '/project/.acadus/acadus.conf': 'acadus.knowledge-base.path = "refs/kb"\n' },
      platform: { resources: sourceResources() as unknown as InMemoryResources },
      registrations: [registerConfigServices, registerKbServices],
    });
    expect(await workspace.get(KnowledgeBaseServiceKey).root()).toBe('/project/refs/kb');
  });

  it('need the config services, and say so', () => {
    const { workspace } = createTestWorkspace({ registrations: [registerKbServices] });
    expect(() => workspace.get(KnowledgeBaseServiceKey)).toThrow(/acadus\.config/);
  });
});
