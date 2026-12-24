import path from 'node:path';
import type { IconShape } from '@acadus/tikz-engine';
import { serviceKey } from '../contracts';
import type { AcadusWorkspace } from '../contracts/workspace';

/** An open icon set. All of them allow use in a paper without a credit; the license is still written next to an icon. */
export interface IconSet {
  id: string;
  name: string;
  license: string;
}

/** Sets a person can download to search without a connection, by field. None is part of Acadus. */
export interface IconPack {
  id: string;
  name: string;
  description: string;
  sets: readonly string[];
  /** About how many. */
  icons: number;
  /** Of the download, in MB. */
  sizeMb: number;
}

export interface FoundIcon {
  /** `set:name`, as Iconify writes it. */
  id: string;
  set: string;
  license: string;
  /** From a downloaded pack. */
  offline: boolean;
  shape: IconShape;
}

export interface IconStatus {
  online: boolean;
  packs: (IconPack & { installed: boolean })[];
}

export interface IconSearch {
  icons: FoundIcon[];
  /** Whether icon sets were left out because online search is off. */
  offlineOnly: boolean;
  /** Why the online part is missing. */
  problem?: string;
}

const set = (id: string, name: string, license: string): IconSet => ({ id, name, license });

export const ICON_SETS: readonly IconSet[] = [
  set('lucide', 'Lucide', 'ISC'),
  set('tabler', 'Tabler Icons', 'MIT'),
  set('ph', 'Phosphor', 'MIT'),
  set('iconoir', 'Iconoir', 'MIT'),
  set('mdi', 'Material Design Icons', 'Apache-2.0'),
  set('material-symbols', 'Material Symbols', 'Apache-2.0'),
  set('fluent', 'Fluent UI System Icons', 'MIT'),
  set('carbon', 'Carbon', 'Apache-2.0'),
  set('octicon', 'Octicons', 'MIT'),
  set('simple-icons', 'Simple Icons', 'CC0-1.0'),
  set('logos', 'SVG Logos', 'CC0-1.0'),
  set('devicon', 'Devicon', 'MIT'),
  set('skill-icons', 'Skill Icons', 'MIT'),
  set('healthicons', 'Health Icons', 'MIT'),
  set('medical-icon', 'Medical Icons', 'MIT'),
  set('maki', 'Maki', 'CC0-1.0'),
  set('temaki', 'Temaki', 'CC0-1.0'),
  set('wi', 'Weather Icons', 'OFL-1.1'),
  set('academicons', 'Academicons', 'OFL-1.1'),
];

export const ICON_PACKS: readonly IconPack[] = [
  {
    id: 'essentials',
    name: 'Essentials',
    description: 'Line icons for people, documents, data and devices',
    sets: ['lucide', 'tabler'],
    icons: 9200,
    sizeMb: 3,
  },
  {
    id: 'software',
    name: 'Software and AI logos',
    description: 'Logos of languages, frameworks, models and services',
    sets: ['simple-icons', 'devicon'],
    icons: 4700,
    sizeMb: 11,
  },
  {
    id: 'computing',
    name: 'Computing and data',
    description: 'Servers, networks, pipelines and version control',
    sets: ['carbon', 'octicon'],
    icons: 3400,
    sizeMb: 2,
  },
  {
    id: 'medicine',
    name: 'Medicine and health',
    description: 'Organs, conditions, devices and care',
    sets: ['healthicons', 'medical-icon'],
    icons: 2200,
    sizeMb: 3,
  },
  {
    id: 'geography',
    name: 'Maps and weather',
    description: 'Places, transport and weather',
    sets: ['maki', 'temaki', 'wi'],
    icons: 900,
    sizeMb: 1,
  },
  {
    id: 'academia',
    name: 'Academia',
    description: 'Logos of publishers, archives and scholarly services',
    sets: ['academicons'],
    icons: 150,
    sizeMb: 0.3,
  },
];

const API = 'https://api.iconify.design';
const PACKAGES = 'https://cdn.jsdelivr.net/npm/@iconify-json';
const SEARCH_TIMEOUT_MS = 10_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const MAX_SET_BYTES = 30 * 1024 * 1024;
const MAX_RESULTS = 64;
const MAX_KNOWN = 5000;
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface IconHttp {
  /** The body of a successful answer. Rejects with a short reason otherwise. */
  get(url: string, limits: { timeoutMs: number; maxBytes: number }): Promise<string>;
}

export const fetchIcons: IconHttp = {
  async get(url, { timeoutMs, maxBytes }) {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    if (text.length > maxBytes) throw new Error('the answer is too large');
    return text;
  },
};

/** Takes the place of {@link fetchIcons}, for tests: they never use the network. */
export const IconHttpKey = serviceKey<IconHttp>('acadus.tikz.iconHttp');

export const TikzIconServiceKey = serviceKey<TikzIconService>('acadus.tikz.icons');

type Json = Record<string, unknown>;
const record = (value: unknown): Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {};
const number = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** The icons of an Iconify JSON file. Aliases that only rename are followed; those that turn an icon are left out. */
export function readIconSet(json: unknown): Map<string, IconShape> {
  const file = record(json);
  const out = new Map<string, IconShape>();
  for (const [name, value] of Object.entries(record(file.icons))) {
    const icon = record(value);
    if (!NAME.test(name) || typeof icon.body !== 'string' || icon.hidden === true) continue;
    const size = (key: string, fallback: number) =>
      number(icon[key]) ?? number(file[key]) ?? fallback;
    out.set(name, {
      body: icon.body,
      width: size('width', 16),
      height: size('height', 16),
      left: size('left', 0),
      top: size('top', 0),
    });
  }
  const aliases = record(file.aliases);
  for (const name of Object.keys(aliases)) {
    if (!NAME.test(name) || out.has(name)) continue;
    let at = name;
    for (let step = 0; step < 5 && !out.has(at); step++) {
      const alias = record(aliases[at]);
      if (typeof alias.parent !== 'string' || Object.keys(alias).length > 1) break;
      at = alias.parent;
    }
    const shape = out.get(at);
    if (shape) out.set(name, shape);
  }
  return out;
}

/** How well a name answers a search: every word must be in it, whole words before beginnings before the rest. */
function score(name: string, words: readonly string[]): number {
  const parts = name.split('-');
  let total = 0;
  for (const word of words) {
    if (parts.includes(word)) total += 3;
    else if (parts.some((part) => part.startsWith(word))) total += 2;
    else if (name.includes(word)) total += 1;
    else return 0;
  }
  return total + 1 / (1 + parts.length);
}

/**
 * Finds icons for diagrams in open icon sets. Online search asks the public Iconify API and is off until the person
 * turns it on, since it sends the search words there. Downloaded packs are searched on this computer. Both live in
 * `~/.acadus/icons`, so every editor and the command line share them.
 */
export class TikzIconService {
  private readonly found = new Map<string, FoundIcon>();
  private readonly sets = new Map<string, Promise<Map<string, IconShape>>>();

  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly http: IconHttp = fetchIcons,
  ) {}

  private get fs() {
    return this.workspace.platform.fs;
  }

  private file(name: string): string {
    return path.join(this.workspace.platform.env.homeDir, '.acadus', 'icons', `${name}.json`);
  }

  private async readJson(name: string): Promise<unknown> {
    try {
      return JSON.parse(Buffer.from(await this.fs.readFile(this.file(name))).toString('utf8'));
    } catch {
      return undefined;
    }
  }

  private async write(name: string, value: unknown): Promise<void> {
    await this.fs.mkdir(path.dirname(this.file(name)));
    await this.fs.writeFileAtomic(this.file(name), Buffer.from(JSON.stringify(value)));
  }

  async isOnline(): Promise<boolean> {
    return record(await this.readJson('settings')).online === true;
  }

  async setOnline(online: boolean): Promise<void> {
    await this.write('settings', { ...record(await this.readJson('settings')), online });
  }

  private async hasSet(id: string): Promise<boolean> {
    return (await this.fs.stat(this.file(`set-${id}`)).catch(() => undefined))?.type === 'file';
  }

  private async installedSets(): Promise<IconSet[]> {
    const has = await Promise.all(ICON_SETS.map((s) => this.hasSet(s.id)));
    return ICON_SETS.filter((_, i) => has[i]);
  }

  async status(): Promise<IconStatus> {
    const installed = new Set((await this.installedSets()).map((s) => s.id));
    return {
      online: await this.isOnline(),
      packs: ICON_PACKS.map((pack) => ({
        ...pack,
        installed: pack.sets.every((id) => installed.has(id)),
      })),
    };
  }

  /** Downloads the sets of a pack. A set that is there already is replaced by its current version. */
  async install(id: string): Promise<void> {
    const pack = ICON_PACKS.find((p) => p.id === id);
    if (!pack) throw new Error(`There is no icon pack ${id}.`);
    const files = await Promise.all(
      pack.sets.map(async (name) => {
        let json: unknown;
        try {
          json = JSON.parse(
            await this.http.get(`${PACKAGES}/${name}@1/icons.json`, {
              timeoutMs: DOWNLOAD_TIMEOUT_MS,
              maxBytes: MAX_SET_BYTES,
            }),
          );
        } catch (error) {
          throw new Error(`${pack.name} could not be downloaded: ${reason(error)}.`, {
            cause: error,
          });
        }
        if (readIconSet(json).size === 0) {
          throw new Error(`${pack.name} could not be downloaded: the file has no icons.`);
        }
        return { name, json };
      }),
    );
    for (const { name, json } of files) {
      await this.write(`set-${name}`, json);
      this.sets.delete(name);
    }
  }

  /** Deletes the sets of a pack, except those another downloaded pack uses. */
  async remove(id: string): Promise<void> {
    const { packs } = await this.status();
    const pack = packs.find((p) => p.id === id);
    if (!pack) throw new Error(`There is no icon pack ${id}.`);
    const kept = new Set(packs.filter((p) => p.installed && p.id !== id).flatMap((p) => p.sets));
    for (const name of pack.sets) {
      if (kept.has(name) || !(await this.hasSet(name))) continue;
      await this.fs.remove(this.file(`set-${name}`));
      this.sets.delete(name);
    }
  }

  private localSet(id: string): Promise<Map<string, IconShape>> {
    let loading = this.sets.get(id);
    if (!loading) {
      loading = this.readJson(`set-${id}`).then(readIconSet);
      this.sets.set(id, loading);
    }
    return loading;
  }

  private remember(from: IconSet, name: string, shape: IconShape, offline: boolean): FoundIcon {
    const icon = {
      id: `${from.id}:${name}`,
      set: from.name,
      license: from.license,
      offline,
      shape,
    };
    if (this.found.size >= MAX_KNOWN) this.found.clear();
    this.found.set(icon.id, icon);
    return icon;
  }

  /**
   * Icons whose names match, those of downloaded packs first. `online` allows this one search to go to Iconify.
   */
  async search(
    query: string,
    options: { online: boolean; set?: string | undefined; limit?: number | undefined },
  ): Promise<IconSearch> {
    const words = query
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
      .slice(0, 6);
    const limit = Math.max(1, Math.min(options.limit ?? 48, MAX_RESULTS));
    const wanted = ICON_SETS.filter((s) => options.set === undefined || s.id === options.set);
    if (wanted.length === 0) throw new Error(`There is no icon set ${options.set}.`);
    if (words.length === 0) return { icons: [], offlineOnly: !options.online };
    const installed = new Set((await this.installedSets()).map((s) => s.id));
    const local: { icon: () => FoundIcon; score: number }[] = [];
    for (const from of wanted.filter((s) => installed.has(s.id))) {
      for (const [name, shape] of await this.localSet(from.id)) {
        const value = score(name, words);
        if (value > 0)
          local.push({ icon: () => this.remember(from, name, shape, true), score: value });
      }
    }
    const icons = local
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((l) => l.icon());
    const remote = wanted.filter((s) => !installed.has(s.id));
    if (!options.online) return { icons, offlineOnly: remote.length > 0 };
    if (remote.length === 0 || icons.length >= limit) return { icons, offlineOnly: false };
    try {
      icons.push(...(await this.searchOnline(words, remote, limit - icons.length)));
      return { icons, offlineOnly: false };
    } catch (error) {
      return { icons, offlineOnly: false, problem: `Iconify did not answer: ${reason(error)}.` };
    }
  }

  private async searchOnline(
    words: readonly string[],
    sets: readonly IconSet[],
    limit: number,
  ): Promise<FoundIcon[]> {
    const parameters = new URLSearchParams({
      query: words.join(' '),
      // The API answers at least 32.
      limit: String(Math.max(32, limit)),
      prefixes: sets.map((s) => s.id).join(','),
    });
    const limits = { timeoutMs: SEARCH_TIMEOUT_MS, maxBytes: MAX_SET_BYTES };
    const answer = record(
      JSON.parse(await this.http.get(`${API}/search?${parameters.toString()}`, limits)),
    );
    const ids = (Array.isArray(answer.icons) ? answer.icons : [])
      .filter((id): id is string => typeof id === 'string')
      .slice(0, limit);
    await this.fetchIcons(ids);
    return ids.flatMap((id) => this.found.get(id) ?? []);
  }

  /** Loads icons that are not known yet, one request for each set. */
  private async fetchIcons(ids: readonly string[]): Promise<void> {
    const bySet = new Map<IconSet, string[]>();
    for (const id of ids) {
      const [prefix, name, more] = id.split(':');
      const from = ICON_SETS.find((s) => s.id === prefix);
      if (!from || !name || more !== undefined || !NAME.test(name) || this.found.has(id)) continue;
      bySet.set(from, [...(bySet.get(from) ?? []), name]);
    }
    await Promise.all(
      [...bySet].map(async ([from, names]) => {
        const text = await this.http.get(`${API}/${from.id}.json?icons=${names.join(',')}`, {
          timeoutMs: SEARCH_TIMEOUT_MS,
          maxBytes: MAX_SET_BYTES,
        });
        const shapes = readIconSet(JSON.parse(text));
        for (const name of names) {
          const shape = shapes.get(name);
          if (shape) this.remember(from, name, shape, false);
        }
      }),
    );
  }

  /** One icon by id: from an earlier search, a downloaded pack or, when `online`, from Iconify. */
  async get(id: string, options: { online: boolean }): Promise<FoundIcon | undefined> {
    const known = this.found.get(id);
    if (known) return known;
    const [prefix, name] = id.split(':');
    const from = ICON_SETS.find((s) => s.id === prefix);
    if (!from || !name) return undefined;
    if (await this.hasSet(from.id)) {
      const shape = (await this.localSet(from.id)).get(name);
      if (shape) return this.remember(from, name, shape, true);
    }
    if (options.online) await this.fetchIcons([id]);
    return this.found.get(id);
  }
}

function reason(error: unknown): string {
  if (error instanceof Error && error.name === 'TimeoutError') return 'it took too long';
  if (error instanceof SyntaxError) return 'the answer cannot be read';
  if (error instanceof TypeError) return 'there is no connection';
  return error instanceof Error ? error.message : String(error);
}
