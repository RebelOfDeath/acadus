import { describe, expect, it } from 'vitest';
import { readKbFacts } from '../../../src/kb/contextKeys';
import { KbServerAccountsKey } from '@acadus/core';
import { kbWorkspace, workspaceWithKb } from './support';

const connection = (kind: 'folder' | 'server') => ({
  kind,
  commandPrefix: [],
  remoteRoot: '',
  serverUrl: kind === 'server' ? 'https://kb.example.org' : '',
  serverSlug: kind === 'server' ? 'hall' : '',
});

function folder(options: {
  present: boolean;
  kind?: 'folder' | 'server';
  upstreams?: number;
  hosted?: number;
  fails?: boolean;
}) {
  return workspaceWithKb({
    status: () =>
      options.fails
        ? Promise.reject(new Error('unreadable'))
        : Promise.resolve({
            present: options.present,
            connection: connection(options.kind ?? 'folder'),
            upstreams: new Array<unknown>(options.upstreams ?? 0).fill({}),
          } as never),
    hostedKbs: () => Promise.resolve(new Array<unknown>(options.hosted ?? 0).fill({}) as never),
  }).workspace;
}

describe('the facts behind the when clauses of the knowledge base commands (ACT-11 to ACT-17)', () => {
  it('are all off with no folder or a folder without a knowledge base', async () => {
    const none = {
      present: false,
      isServer: false,
      hasHosted: false,
      hasUpstreams: false,
      signedIn: false,
    };
    expect(await readKbFacts([])).toEqual(none);
    expect(await readKbFacts([folder({ present: false })])).toEqual(none);
  });

  it('say a knowledge base is present, hosted, subscribed or a server one when any folder has it', async () => {
    expect(
      await readKbFacts([
        folder({ present: false }),
        folder({ present: true, upstreams: 2, hosted: 1 }),
      ]),
    ).toEqual({
      present: true,
      isServer: false,
      hasHosted: true,
      hasUpstreams: true,
      signedIn: false,
    });
    expect(await readKbFacts([folder({ present: true, kind: 'server', hosted: 1 })])).toEqual({
      present: true,
      isServer: true,
      hasHosted: true,
      hasUpstreams: false,
      signedIn: false,
    });
  });

  it('count a folder whose knowledge base cannot be read as having none, and go on with the others', async () => {
    expect(
      await readKbFacts([folder({ present: true, fails: true }), folder({ present: true })]),
    ).toMatchObject({ present: true });
    expect(await readKbFacts([folder({ present: true, fails: true })])).toMatchObject({
      present: false,
    });
  });
});

describe('the signed-in fact (ACT-37)', () => {
  it('is on when a token of a server is stored, also a rejected one, and off otherwise', async () => {
    const t = await kbWorkspace();
    expect((await readKbFacts([t.workspace])).signedIn).toBe(false);
    await t.workspace
      .get(KbServerAccountsKey)
      .signedIn('https://kb.example.org', 'alice@example.org');
    expect((await readKbFacts([t.workspace])).signedIn).toBe(true);
    await t.workspace.get(KbServerAccountsKey).markRejected('https://kb.example.org');
    expect((await readKbFacts([t.workspace])).signedIn).toBe(true);
    await t.workspace.get(KbServerAccountsKey).forget('https://kb.example.org');
    expect((await readKbFacts([t.workspace])).signedIn).toBe(false);
  });
});
