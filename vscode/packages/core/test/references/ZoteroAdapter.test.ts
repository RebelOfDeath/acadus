import { afterEach, describe, expect, it } from 'vitest';
import {
  createZoteroHttp,
  formUrlEncode,
  PERSONAL_ZOTERO_LIBRARY,
  ZoteroAdapter,
  type ZoteroHttp,
  type ZoteroHttpResult,
  type ZoteroLibrary,
} from '../../src';
import { createTestWorkspace } from '../../src/testing';
import { FakeZoteroServer, type FakeRoute } from '../helpers/fakeZoteroServer';

const personal = PERSONAL_ZOTERO_LIBRARY;
const group42: ZoteroLibrary = { id: '42', name: 'Some Group', isGroup: true };

async function adapterWith(
  http: ZoteroHttp,
  settings: { base?: string; groups?: string } = {},
): Promise<ZoteroAdapter> {
  const { workspace, platform } = createTestWorkspace();
  await platform.settings.update(
    'acadus.zotero.localApiBaseUrl',
    settings.base ?? 'http://127.0.0.1:23119',
    'workspace',
  );
  if (settings.groups !== undefined) {
    await platform.settings.update(
      'acadus.zotero.additionalGroupIds',
      settings.groups,
      'workspace',
    );
  }
  return new ZoteroAdapter(workspace, http);
}

const fixed =
  (statusCode = 200, body = '[]'): ZoteroHttp =>
  async () => ({ statusCode, body });
const router =
  (route: (url: string) => ZoteroHttpResult): ZoteroHttp =>
  async (url) =>
    route(url);

const itemsJson = (count: number, offset = 0): string =>
  JSON.stringify(
    Array.from({ length: count }, (_, i) => ({
      key: `K${offset + i}`,
      data: { title: `Item ${offset + i}` },
    })),
  );

describe('ZoteroAdapter', () => {
  it('testIsConfiguredWhenBaseUrlIsSet', async () => {
    expect((await adapterWith(fixed())).isConfigured()).toBe(true);
  });

  it('testIsNotConfiguredWhenBaseUrlIsBlank', async () => {
    expect((await adapterWith(fixed(), { base: '' })).isConfigured()).toBe(false);
    expect((await adapterWith(fixed(), { base: '   ' })).isConfigured()).toBe(false);
  });

  it('testTestConnectionSucceedsOnHttp200', async () => {
    const result = await (await adapterWith(fixed(200))).testConnection();
    expect(result).toEqual({ connected: true, detail: 'Connected to Zotero (HTTP 200).' });
  });

  it('testTestConnectionFailsOnNon2xx', async () => {
    const result = await (await adapterWith(fixed(404))).testConnection();
    expect(result.connected).toBe(false);
    expect(result.detail).toBe('Zotero responded with HTTP 404.');
  });

  it('says what to set when the base URL is blank, and what to enable when Zotero cannot be reached', async () => {
    expect((await (await adapterWith(fixed(), { base: '' })).testConnection()).detail).toBe(
      'Set a local API base URL in Settings > Tools > Acadus > Zotero Library first.',
    );
    const refusing: ZoteroHttp = async () => {
      throw new Error('ECONNREFUSED');
    };
    const result = await (
      await adapterWith(refusing, { base: 'http://127.0.0.1:23119/' })
    ).testConnection();
    expect(result.connected).toBe(false);
    expect(result.detail).toBe(
      'Could not reach Zotero at http://127.0.0.1:23119. Make sure Zotero is running and "Allow other applications" is enabled in Zotero\'s Settings > Advanced.',
    );
  });

  it('requests one item of the library to test the connection', async () => {
    const urls: string[] = [];
    const adapter = await adapterWith(
      async (url) => (urls.push(url), { statusCode: 200, body: '[]' }),
      {
        base: ' http://127.0.0.1:23119// ',
      },
    );
    await adapter.testConnection();
    await adapter.testConnection(group42);
    expect(urls).toEqual([
      'http://127.0.0.1:23119/api/users/0/items?limit=1&format=json',
      'http://127.0.0.1:23119/api/groups/42/items?limit=1&format=json',
    ]);
  });

  it('testSearchItemsParsesResponseBodyAndStampsTheRequestedLibrary', async () => {
    const body = '[{"key": "K1", "data": {"title": "Found It"}}]';
    const result = await (await adapterWith(fixed(200, body))).searchItems(group42, 'found');
    expect(result.error).toBeUndefined();
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.title).toBe('Found It');
    expect(result.items[0]?.library).toEqual(group42);
  });

  it('testSearchItemsReturnsErrorOnNon2xx', async () => {
    const result = await (await adapterWith(fixed(500, ''))).searchItems(personal, 'anything');
    expect(result.items).toEqual([]);
    expect(result.error).toBe('Zotero responded with HTTP 500.');
  });

  it('search errors: not configured, malformed JSON, and a failing request', async () => {
    expect(
      (await (await adapterWith(fixed(), { base: '' })).searchItems(personal, 'x')).error,
    ).toBe('Zotero is not configured.');
    const malformed = await (await adapterWith(fixed(200, 'not json'))).searchItems(personal, 'x');
    expect(malformed.error).toMatch(/^Search failed: /);
    const failing = await (
      await adapterWith(async () => {
        throw new Error('boom');
      })
    ).searchItems(personal, 'x');
    expect(failing.error).toBe('Search failed: boom');
  });

  it('testItemLinkForPersonalLibrary', async () => {
    expect((await adapterWith(fixed())).itemLink(personal, 'ABCD')).toBe(
      'zotero://select/library/items/ABCD',
    );
  });

  it('testItemLinkForGroupLibrary', async () => {
    expect((await adapterWith(fixed())).itemLink(group42, 'ABCD')).toBe(
      'zotero://select/groups/42/items/ABCD',
    );
  });

  describe('libraries', () => {
    it('testFetchLibrariesAlwaysIncludesPersonalFirst', async () => {
      expect(await (await adapterWith(fixed(200, '[]'))).fetchLibraries()).toEqual([personal]);
      expect(await (await adapterWith(fixed(), { base: '' })).fetchLibraries()).toEqual([personal]);
    });

    it('testFetchLibrariesDiscoversGroupsFromTheGroupsEndpoint', async () => {
      const adapter = await adapterWith(
        router((url) =>
          url.includes('/users/0/groups')
            ? { statusCode: 200, body: '[{"id": 42, "data": {"name": "Some Group"}}]' }
            : { statusCode: 200, body: '[]' },
        ),
      );
      expect(await adapter.fetchLibraries()).toEqual([personal, group42]);
    });

    it('testFetchLibrariesMergesManuallyConfiguredGroupIdsNotAlreadyDiscovered', async () => {
      const adapter = await adapterWith(
        router((url) => {
          if (url.includes('/users/0/groups')) return { statusCode: 200, body: '[]' };
          if (url.includes('/groups/99'))
            return { statusCode: 200, body: '{"id": 99, "data": {"name": "Manual Group"}}' };
          return { statusCode: 404, body: '' };
        }),
        { groups: '99' },
      );
      expect(await adapter.fetchLibraries()).toEqual([
        personal,
        { id: '99', name: 'Manual Group', isGroup: true },
      ]);
    });

    it('testFetchLibrariesDegradesToPersonalOnlyWhenGroupDiscoveryFails', async () => {
      expect(await (await adapterWith(fixed(500, ''))).fetchLibraries()).toEqual([personal]);
      const throwing: ZoteroHttp = async () => {
        throw new Error('down');
      };
      expect(await (await adapterWith(throwing)).fetchLibraries()).toEqual([personal]);
      expect(await (await adapterWith(fixed(200, 'garbage'))).fetchLibraries()).toEqual([personal]);
    });

    it('lists discovered groups, then manual ones (named Group <id> when they cannot be resolved), skipping discovered ids', async () => {
      const seen: string[] = [];
      const adapter = await adapterWith(
        router((url) => {
          seen.push(url);
          if (url.includes('/users/0/groups')) {
            return {
              statusCode: 200,
              body: '[{"id": 42, "data": {"name": "Some Group"}}, {"id": 5, "data": {"name": ""}}]',
            };
          }
          return { statusCode: 404, body: '' };
        }),
        { groups: ' 42 , 7,, 8 ' },
      );
      const libraries = await adapter.fetchLibraries();
      expect(libraries.map((l) => [l.id, l.name])).toEqual([
        ['0', 'My Library'],
        ['42', 'Some Group'],
        ['5', 'Group 5'],
        ['7', 'Group 7'],
        ['8', 'Group 8'],
      ]);
      expect(seen.some((u) => u.includes('/groups/42?'))).toBe(false);
      expect(seen.filter((u) => u.includes('/api/groups/')).length).toBe(2);
    });

    it('lists a manual id twice when it is listed twice (ported as it is)', async () => {
      const adapter = await adapterWith(fixed(404, ''), { groups: '7,7' });
      expect((await adapter.fetchLibraries()).map((l) => l.id)).toEqual(['0', '7', '7']);
    });
  });

  describe('collections', () => {
    it('testFetchCollectionsBuildsTreeAcrossLevels', async () => {
      const adapter = await adapterWith(
        router((url) => {
          if (url.includes('/collections/AAAA/collections'))
            return { statusCode: 200, body: '[{"key": "CCCC", "data": {"name": "Child"}}]' };
          if (url.includes('/collections/BBBB/collections')) return { statusCode: 200, body: '[]' };
          if (url.includes('/collections/CCCC/collections')) return { statusCode: 200, body: '[]' };
          if (url.endsWith('/collections?format=json&limit=100')) {
            return {
              statusCode: 200,
              body: '[{"key": "AAAA", "data": {"name": "Top A"}}, {"key": "BBBB", "data": {"name": "Top B"}}]',
            };
          }
          return { statusCode: 404, body: '' };
        }),
      );
      const collections = await adapter.fetchCollections(personal);
      expect(collections.map((c) => [c.key, c.parentKey])).toEqual([
        ['AAAA', null],
        ['BBBB', null],
        ['CCCC', 'AAAA'],
      ]);
      expect(collections.every((c) => c.library === personal)).toBe(true);
    });

    it('testFetchCollectionsRespectsMaxCollectionsCap', async () => {
      const adapter = await adapterWith(
        router((url) =>
          url.includes('/collections?')
            ? {
                statusCode: 200,
                body: '[{"key":"A","data":{"name":"A"}},{"key":"B","data":{"name":"B"}},{"key":"C","data":{"name":"C"}}]',
              }
            : { statusCode: 200, body: '[]' },
        ),
      );
      expect(await adapter.fetchCollections(personal, 2)).toHaveLength(2);
    });

    it('testFetchCollectionsReturnsEmptyWhenNotConfigured', async () => {
      expect(await (await adapterWith(fixed(), { base: '' })).fetchCollections(personal)).toEqual(
        [],
      );
    });

    it('testFetchCollectionsWorksForAGroupLibrary', async () => {
      const adapter = await adapterWith(
        router((url) =>
          url.includes('/groups/42/collections?')
            ? { statusCode: 200, body: '[{"key": "GG1", "data": {"name": "Group Folder"}}]' }
            : { statusCode: 200, body: '[]' },
        ),
      );
      const collections = await adapter.fetchCollections(group42);
      expect(collections).toHaveLength(1);
      expect(collections[0]?.library).toEqual(group42);
    });

    it('stops at 500 collections by default', async () => {
      const page = JSON.stringify(
        Array.from({ length: 100 }, (_, i) => ({ key: `C${i}`, data: { name: `n${i}` } })),
      );
      const adapter = await adapterWith(router(() => ({ statusCode: 200, body: page })));
      expect(await adapter.fetchCollections(personal)).toHaveLength(500);
    });

    it('stops quietly at the first failed request and keeps what it has', async () => {
      let calls = 0;
      const adapter = await adapterWith(
        router(() => {
          calls += 1;
          return calls === 1
            ? {
                statusCode: 200,
                body: '[{"key":"A","data":{"name":"A"}},{"key":"B","data":{"name":"B"}}]',
              }
            : { statusCode: 500, body: '' };
        }),
      );
      const collections = await adapter.fetchCollections(personal);
      expect(collections.map((c) => c.key)).toEqual(['A', 'B']);
      expect(calls).toBe(2);
    });

    it('also stops when a request throws', async () => {
      let calls = 0;
      const adapter = await adapterWith(async () => {
        calls += 1;
        if (calls === 1) return { statusCode: 200, body: '[{"key":"A","data":{"name":"A"}}]' };
        throw new Error('gone');
      });
      expect((await adapter.fetchCollections(personal)).map((c) => c.key)).toEqual(['A']);
    });

    it('throws for malformed JSON in a collection answer (ported as it is)', async () => {
      const adapter = await adapterWith(fixed(200, '<html>'));
      await expect(adapter.fetchCollections(personal)).rejects.toThrow();
    });
  });

  describe('collection items', () => {
    it('testFetchCollectionItemsPaginatesAcrossPages', async () => {
      const adapter = await adapterWith(
        router((url) => {
          if (url.includes('start=0')) return { statusCode: 200, body: itemsJson(100, 0) };
          if (url.includes('start=100')) return { statusCode: 200, body: itemsJson(1, 100) };
          return { statusCode: 404, body: '' };
        }),
      );
      const result = await adapter.fetchCollectionItems(personal, 'COLLKEY');
      expect(result.error).toBeUndefined();
      expect(result.items).toHaveLength(101);
      expect(result.truncated).toBe(false);
    });

    it('testFetchCollectionItemsTruncatesAtMaxItems', async () => {
      const adapter = await adapterWith(
        router((url) =>
          url.includes('start=0')
            ? { statusCode: 200, body: itemsJson(100) }
            : { statusCode: 200, body: '[]' },
        ),
      );
      const result = await adapter.fetchCollectionItems(personal, 'COLLKEY', 5);
      expect(result.items).toHaveLength(5);
      expect(result.truncated).toBe(true);
    });

    it('testFetchCollectionItemsReturnsErrorOnNon2xx', async () => {
      const result = await (
        await adapterWith(fixed(500, ''))
      ).fetchCollectionItems(personal, 'COLLKEY');
      expect(result.error).toBe('Zotero responded with HTTP 500.');
      expect(result.items).toEqual([]);
    });

    it('with the default limits it stops at exactly 500 items and never reports truncation (ported as it is)', async () => {
      const adapter = await adapterWith(router(() => ({ statusCode: 200, body: itemsJson(100) })));
      const result = await adapter.fetchCollectionItems(personal, 'COLL');
      expect(result.items).toHaveLength(500);
      expect(result.truncated).toBe(false);
    });

    it('requests top-level items page by page', async () => {
      const urls: string[] = [];
      const adapter = await adapterWith(
        async (url) => (
          urls.push(url),
          { statusCode: 200, body: itemsJson(urls.length === 1 ? 100 : 3) }
        ),
      );
      await adapter.fetchCollectionItems(group42, 'KEY1');
      expect(urls).toEqual([
        'http://127.0.0.1:23119/api/groups/42/collections/KEY1/items/top?format=json&limit=100&start=0',
        'http://127.0.0.1:23119/api/groups/42/collections/KEY1/items/top?format=json&limit=100&start=100',
      ]);
    });

    it('returns the items so far with an error when a later page fails or throws', async () => {
      let calls = 0;
      const failing = await adapterWith(
        router(() =>
          ++calls === 1 ? { statusCode: 200, body: itemsJson(100) } : { statusCode: 503, body: '' },
        ),
      );
      const r1 = await failing.fetchCollectionItems(personal, 'K');
      expect(r1.items).toHaveLength(100);
      expect(r1.error).toBe('Zotero responded with HTTP 503.');

      calls = 0;
      const throwing = await adapterWith(async () => {
        if (++calls === 1) return { statusCode: 200, body: itemsJson(100) };
        throw new Error('socket hang up');
      });
      const r2 = await throwing.fetchCollectionItems(personal, 'K');
      expect(r2.items).toHaveLength(100);
      expect(r2.error).toBe('Fetch failed: socket hang up');
    });

    it('is not configured without a base URL', async () => {
      const result = await (
        await adapterWith(fixed(), { base: '' })
      ).fetchCollectionItems(personal, 'K');
      expect(result.error).toBe('Zotero is not configured.');
    });
  });

  describe('BibTeX export', () => {
    it('returns the body, and null for non-2xx, a blank body, an exception or no base URL', async () => {
      expect(await (await adapterWith(fixed(200, '@misc{a,}'))).fetchBibTex(personal, 'KEY')).toBe(
        '@misc{a,}',
      );
      expect(
        await (await adapterWith(fixed(404, '@misc{a,}'))).fetchBibTex(personal, 'KEY'),
      ).toBeNull();
      expect(await (await adapterWith(fixed(200, '  \n'))).fetchBibTex(personal, 'KEY')).toBeNull();
      expect(
        await (
          await adapterWith(async () => {
            throw new Error('x');
          })
        ).fetchBibTex(personal, 'KEY'),
      ).toBeNull();
      expect(
        await (await adapterWith(fixed(), { base: '' })).fetchBibTex(personal, 'KEY'),
      ).toBeNull();
    });

    it('requests the bibtex format of the item', async () => {
      const urls: string[] = [];
      const adapter = await adapterWith(
        async (url) => (urls.push(url), { statusCode: 200, body: 'x' }),
      );
      await adapter.fetchBibTex(group42, 'ABCD');
      expect(urls).toEqual(['http://127.0.0.1:23119/api/groups/42/items/ABCD?format=bibtex']);
    });
  });
});

describe('formUrlEncode', () => {
  it('encodes like Java URLEncoder: plus for a space, upper-case percent escapes, a few characters kept', () => {
    expect(formUrlEncode('attention 2017')).toBe('attention+2017');
    expect(formUrlEncode('a&b=c/d?e#f')).toBe('a%26b%3Dc%2Fd%3Fe%23f');
    expect(formUrlEncode('keep.-*_ these')).toBe('keep.-*_+these');
    expect(formUrlEncode("~!'()")).toBe('%7E%21%27%28%29');
    expect(formUrlEncode('é 项 😀')).toBe('%C3%A9+%E9%A1%B9+%F0%9F%98%80');
    expect(formUrlEncode('')).toBe('');
    expect(formUrlEncode('%41')).toBe('%2541');
  });
});

describe('ZoteroAdapter over HTTP (a local fake server, never the real Zotero API)', () => {
  const servers: FakeZoteroServer[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.close()));
  });
  const serve = async (routes: FakeRoute[] | FakeRoute): Promise<FakeZoteroServer> => {
    const server = await FakeZoteroServer.start(routes);
    servers.push(server);
    return server;
  };
  const adapterFor = async (baseUrl: string, timeoutMs?: number): Promise<ZoteroAdapter> =>
    adapterWith(createZoteroHttp(timeoutMs), { base: baseUrl });

  it('connects: 200 says connected, 403 says the status, a stopped server says how to enable the API', async () => {
    let status = 200;
    const server = await serve((url) =>
      url.pathname === '/api/users/0/items' ? { status, body: '[]' } : undefined,
    );
    const adapter = await adapterFor(server.baseUrl);
    expect((await adapter.testConnection()).detail).toBe('Connected to Zotero (HTTP 200).');
    status = 403;
    expect((await adapter.testConnection()).detail).toBe('Zotero responded with HTTP 403.');
    await server.close();
    const gone = await adapter.testConnection();
    expect(gone.connected).toBe(false);
    expect(gone.detail).toContain(`Could not reach Zotero at ${server.baseUrl}.`);
    expect(gone.detail).toContain('"Allow other applications"');
  });

  it('sends the search the way Java does: plus for spaces and qmode titleCreatorYear', async () => {
    const server = await serve((url) =>
      url.pathname === '/api/users/0/items'
        ? {
            body: JSON.stringify([
              { key: 'K1', data: { title: 'Attention', itemType: 'conferencePaper' } },
            ]),
          }
        : undefined,
    );
    const adapter = await adapterFor(server.baseUrl);
    const result = await adapter.searchItems(personal, 'attention 2017');
    expect(result.items.map((i) => i.key)).toEqual(['K1']);
    expect(server.requests).toEqual([
      '/api/users/0/items?q=attention+2017&qmode=titleCreatorYear&limit=25&format=json',
    ]);
  });

  it('discovers groups and lists manual ones', async () => {
    const server = await serve([
      (url) =>
        url.pathname === '/api/users/0/groups'
          ? { body: '[{"id": 42, "data": {"name": "Lab"}}]' }
          : undefined,
      (url) =>
        url.pathname === '/api/groups/7'
          ? { body: '{"id": 7, "data": {"name": "Seven"}}' }
          : undefined,
    ]);
    const adapter = await adapterWith(createZoteroHttp(), {
      base: `${server.baseUrl}/`,
      groups: '7, 8',
    });
    expect((await adapter.fetchLibraries()).map((l) => [l.id, l.name])).toEqual([
      ['0', 'My Library'],
      ['42', 'Lab'],
      ['7', 'Seven'],
      ['8', 'Group 8'],
    ]);
  });

  it('walks a collection tree and pages through items', async () => {
    const server = await serve([
      (url) =>
        url.pathname === '/api/users/0/collections'
          ? { body: '[{"key":"A","data":{"name":"A"}}]' }
          : undefined,
      (url) =>
        url.pathname === '/api/users/0/collections/A/collections'
          ? { body: '[{"key":"B","data":{"name":"B"}}]' }
          : undefined,
      (url) =>
        url.pathname === '/api/users/0/collections/B/collections' ? { body: '[]' } : undefined,
      (url) =>
        url.pathname === '/api/users/0/collections/A/items/top'
          ? { body: url.searchParams.get('start') === '0' ? itemsJson(100) : itemsJson(1, 100) }
          : undefined,
    ]);
    const adapter = await adapterFor(server.baseUrl);
    expect((await adapter.fetchCollections(personal)).map((c) => [c.key, c.parentKey])).toEqual([
      ['A', null],
      ['B', 'A'],
    ]);
    const items = await adapter.fetchCollectionItems(personal, 'A');
    expect(items.items).toHaveLength(101);
  });

  it('returns the BibTeX body unchanged, including unicode and CRLF', async () => {
    const bib = '@article{müller2020,\r\n  title = {Über},\r\n}\r\n';
    const server = await serve((url) =>
      url.pathname === '/api/users/0/items/KEY' ? { body: bib } : undefined,
    );
    expect(await (await adapterFor(server.baseUrl)).fetchBibTex(personal, 'KEY')).toBe(bib);
  });

  it('gives up on a server that never answers', async () => {
    const server = await serve(() => ({ hang: true }));
    const adapter = await adapterFor(server.baseUrl, 150);
    const started = Date.now();
    const result = await adapter.testConnection();
    expect(result.connected).toBe(false);
    expect(result.detail).toContain('Could not reach Zotero');
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('reports malformed JSON from a search as a failed search', async () => {
    const server = await serve(() => ({ body: '<html>not json</html>' }));
    const result = await (await adapterFor(server.baseUrl)).searchItems(personal, 'x');
    expect(result.error).toMatch(/^Search failed: /);
  });
});
