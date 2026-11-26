import { type AcadusWorkspace, type Logger, serviceKey } from '../contracts';
import {
  PERSONAL_ZOTERO_LIBRARY,
  type ZoteroCollection,
  type ZoteroCollectionItemsResult,
  type ZoteroConnectionResult,
  type ZoteroLibrary,
  type ZoteroSearchResult,
} from '../model/zotero';
import {
  parseZoteroCollections,
  parseZoteroGroup,
  parseZoteroGroupList,
  parseZoteroItems,
} from './ZoteroParsers';

/** The answer of one GET request. Kotlin: `ZoteroHttpResult`. */
export interface ZoteroHttpResult {
  statusCode: number;
  body: string;
}

/** Sends one GET request. Rejects when the server cannot be reached or does not answer in time. */
export type ZoteroHttp = (url: string) => Promise<ZoteroHttpResult>;

export const ZOTERO_REQUEST_TIMEOUT_MS = 10_000;

/**
 * A {@link ZoteroHttp} that sends a `GET` and gives up after `timeoutMs` (default 10 seconds). The Kotlin
 * client has 5 seconds to connect and 10 for the request; Node has no separate connect timeout, so one
 * limit covers both.
 */
export function createZoteroHttp(timeoutMs = ZOTERO_REQUEST_TIMEOUT_MS): ZoteroHttp {
  return async (url) => {
    const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
    return { statusCode: response.status, body: await response.text() };
  };
}

/** The default {@link ZoteroHttp}. */
export const fetchZoteroHttp: ZoteroHttp = createZoteroHttp();

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isSuccess(statusCode: number): boolean {
  return statusCode >= 200 && statusCode <= 299;
}

/**
 * Java's `URLEncoder.encode(text, UTF_8)`: a space is `+`, the letters, digits and `.-*_` stay, every other
 * byte of the UTF-8 text is `%XX` in upper case. A Zotero stub may match on the URL, so the encoding is the
 * one the Kotlin plugin sends.
 */
export function formUrlEncode(text: string): string {
  let out = '';
  for (const byte of Buffer.from(text, 'utf8')) {
    const ch = String.fromCharCode(byte);
    if (/[A-Za-z0-9.\-*_]/.test(ch)) out += ch;
    else if (byte === 0x20) out += '+';
    else out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/**
 * Reads Zotero's local HTTP API: the desktop client serves a read API on `127.0.0.1` without a key once
 * "Allow other applications on this computer to communicate with Zotero" is on. Every read names a library,
 * since an account has a personal library and any number of group libraries. Groups are read only: no write
 * call exists. Kotlin: `ZoteroAdapter`.
 *
 * The HTTP call is injectable (as the Kotlin test overrides `send`), so tests use a function or a local
 * fake server and never the real Zotero API.
 */
export class ZoteroAdapter {
  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly http: ZoteroHttp = fetchZoteroHttp,
  ) {}

  private get log(): Logger {
    return this.workspace.platform.log;
  }

  private libraryPath(library: ZoteroLibrary): string {
    return library.isGroup ? `/groups/${library.id}` : `/users/${library.id}`;
  }

  /** The base URL without surrounding blanks and trailing slashes. */
  apiBaseUrl(): string {
    return this.workspace.platform.settings
      .get('acadus.zotero.localApiBaseUrl')
      .trim()
      .replace(/\/+$/, '');
  }

  isConfigured(): boolean {
    return this.workspace.platform.settings.get('acadus.zotero.localApiBaseUrl').trim() !== '';
  }

  /**
   * The personal library, then every group the account belongs to (discovered through `/users/0/groups`, best
   * effort), then the group ids the user listed in the settings and that discovery did not return.
   */
  async fetchLibraries(): Promise<ZoteroLibrary[]> {
    const personal = PERSONAL_ZOTERO_LIBRARY;
    if (!this.isConfigured()) return [personal];

    let discovered: [string, string][] = [];
    try {
      const response = await this.http(`${this.apiBaseUrl()}/api/users/0/groups?format=json`);
      if (isSuccess(response.statusCode)) discovered = parseZoteroGroupList(response.body);
    } catch (error) {
      this.log.info(`Zotero group discovery failed: ${errorMessage(error)}`);
      discovered = [];
    }

    const discoveredIds = new Set(discovered.map(([id]) => id));
    const manualIds = this.workspace.platform.settings
      .get('acadus.zotero.additionalGroupIds')
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id !== '' && !discoveredIds.has(id));

    const manual: [string, string][] = [];
    for (const id of manualIds) {
      let found: [string, string] | undefined;
      try {
        const response = await this.http(`${this.apiBaseUrl()}/api/groups/${id}?format=json`);
        if (isSuccess(response.statusCode)) found = parseZoteroGroup(response.body);
      } catch {
        found = undefined;
      }
      manual.push(found ?? [id, `Group ${id}`]);
    }

    const groups = [...discovered, ...manual].map(([id, name]) => ({
      id,
      name: name.trim() === '' ? `Group ${id}` : name,
      isGroup: true,
    }));
    return [personal, ...groups];
  }

  async testConnection(
    library: ZoteroLibrary = PERSONAL_ZOTERO_LIBRARY,
  ): Promise<ZoteroConnectionResult> {
    if (!this.isConfigured()) {
      return {
        connected: false,
        detail: 'Set the local API base URL (the acadus.zotero.localApiBaseUrl setting) first.',
      };
    }
    const url = `${this.apiBaseUrl()}/api${this.libraryPath(library)}/items?limit=1&format=json`;
    try {
      const response = await this.http(url);
      return isSuccess(response.statusCode)
        ? { connected: true, detail: `Connected to Zotero (HTTP ${response.statusCode}).` }
        : { connected: false, detail: `Zotero responded with HTTP ${response.statusCode}.` };
    } catch (error) {
      this.log.info(`Zotero local API connection check failed: ${errorMessage(error)}`);
      return {
        connected: false,
        detail:
          `Could not reach Zotero at ${this.apiBaseUrl()}. Make sure Zotero is running and ` +
          `"Allow other applications" is enabled in Zotero's Settings > Advanced.`,
      };
    }
  }

  async searchItems(
    library: ZoteroLibrary,
    query: string,
    limit = 25,
  ): Promise<ZoteroSearchResult> {
    if (!this.isConfigured()) return { items: [], error: 'Zotero is not configured.' };
    const url =
      `${this.apiBaseUrl()}/api${this.libraryPath(library)}/items` +
      `?q=${formUrlEncode(query)}&qmode=titleCreatorYear&limit=${limit}&format=json`;
    try {
      const response = await this.http(url);
      if (!isSuccess(response.statusCode)) {
        return { items: [], error: `Zotero responded with HTTP ${response.statusCode}.` };
      }
      return { items: parseZoteroItems(response.body, library) };
    } catch (error) {
      this.log.warn(`Zotero library search failed: ${errorMessage(error)}`);
      return { items: [], error: `Search failed: ${errorMessage(error)}` };
    }
  }

  /** The BibTeX export Zotero generates for `itemKey` in `library`, or `null` on any failure. */
  async fetchBibTex(library: ZoteroLibrary, itemKey: string): Promise<string | null> {
    if (!this.isConfigured()) return null;
    const url = `${this.apiBaseUrl()}/api${this.libraryPath(library)}/items/${itemKey}?format=bibtex`;
    try {
      const response = await this.http(url);
      return isSuccess(response.statusCode) && response.body.trim() !== '' ? response.body : null;
    } catch (error) {
      this.log.warn(`Zotero BibTeX export failed for item ${itemKey}: ${errorMessage(error)}`);
      return null;
    }
  }

  /**
   * The whole collection tree of `library`, breadth first, capped at `maxCollections`. Each node's `parentKey`
   * is the collection it was fetched under. The walk stops quietly at the first failed request. A parent with
   * more than 100 children shows only the first 100 (no paging).
   */
  async fetchCollections(
    library: ZoteroLibrary,
    maxCollections = 500,
  ): Promise<ZoteroCollection[]> {
    if (!this.isConfigured()) return [];
    const result: ZoteroCollection[] = [];
    const queue: (string | null)[] = [null];
    while (queue.length > 0 && result.length < maxCollections) {
      const parent = queue.shift() ?? null;
      const segment = parent === null ? '/collections' : `/collections/${parent}/collections`;
      const url = `${this.apiBaseUrl()}/api${this.libraryPath(library)}${segment}?format=json&limit=100`;
      let response: ZoteroHttpResult;
      try {
        response = await this.http(url);
      } catch (error) {
        this.log.warn(`Zotero collection fetch failed: ${errorMessage(error)}`);
        break;
      }
      if (!isSuccess(response.statusCode)) break;

      for (const [key, name] of parseZoteroCollections(response.body)) {
        if (result.length >= maxCollections) break;
        result.push({ key, name, parentKey: parent, library });
        queue.push(key);
      }
    }
    return result;
  }

  /** The top-level items directly in `collectionKey` (child notes and attachments are left out), up to `maxItems`, a page of 100 at a time. */
  async fetchCollectionItems(
    library: ZoteroLibrary,
    collectionKey: string,
    maxItems = 500,
  ): Promise<ZoteroCollectionItemsResult> {
    if (!this.isConfigured())
      return { items: [], truncated: false, error: 'Zotero is not configured.' };
    const items: ZoteroCollectionItemsResult['items'] = [];
    const pageSize = 100;
    let start = 0;
    while (items.length < maxItems) {
      const url =
        `${this.apiBaseUrl()}/api${this.libraryPath(library)}/collections/${collectionKey}/items/top` +
        `?format=json&limit=${pageSize}&start=${start}`;
      let response: ZoteroHttpResult;
      try {
        response = await this.http(url);
      } catch (error) {
        this.log.warn(`Zotero collection item fetch failed: ${errorMessage(error)}`);
        return { items, truncated: false, error: `Fetch failed: ${errorMessage(error)}` };
      }
      if (!isSuccess(response.statusCode)) {
        return {
          items,
          truncated: false,
          error: `Zotero responded with HTTP ${response.statusCode}.`,
        };
      }
      const page = parseZoteroItems(response.body, library);
      if (page.length === 0) break;
      items.push(...page);
      if (page.length < pageSize) break;
      start += pageSize;
    }
    return { items: items.slice(0, maxItems), truncated: items.length > maxItems };
  }

  /** The deep link back into the Zotero desktop client for an item. */
  itemLink(library: ZoteroLibrary, key: string): string {
    return library.isGroup
      ? `zotero://select/groups/${library.id}/items/${key}`
      : `zotero://select/library/items/${key}`;
  }
}

export const ZoteroAdapterKey = serviceKey<ZoteroAdapter>('acadus.references.zotero');
