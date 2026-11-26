import type { ZoteroItem, ZoteroLibrary } from '../model/zotero';

/** The Zotero API answered with JSON that does not have the expected shape. */
export class ZoteroParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZoteroParseError';
  }
}

// These parsers follow kotlinx.serialization with `ignoreUnknownKeys`: unknown fields are ignored, a missing
// field takes its default, and a field of the wrong type (a number for a string, a `null`) is an error.

type Json = unknown;

function isRecord(value: Json): value is Record<string, Json> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJson(body: string): Json {
  try {
    return JSON.parse(body) as Json;
  } catch (error) {
    throw new ZoteroParseError(
      `Zotero sent malformed JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function asArray(value: Json, what: string): Json[] {
  if (!Array.isArray(value)) throw new ZoteroParseError(`Expected a JSON array of ${what}.`);
  return value;
}

function asObject(value: Json, what: string): Record<string, Json> {
  if (!isRecord(value)) throw new ZoteroParseError(`Expected a JSON object for ${what}.`);
  return value;
}

function optionalObject(owner: Record<string, Json>, field: string): Record<string, Json> {
  const value = owner[field];
  if (value === undefined) return {};
  return asObject(value, field);
}

function optionalString(owner: Record<string, Json>, field: string): string {
  const value = owner[field];
  if (value === undefined) return '';
  if (typeof value !== 'string') throw new ZoteroParseError(`Field '${field}' must be a string.`);
  return value;
}

function isBlank(text: string): boolean {
  return text.trim() === '';
}

function summarizeCreators(creators: Json[]): string {
  return creators
    .map((creator) => {
      const c = asObject(creator, 'creator');
      const name = optionalString(c, 'name');
      if (!isBlank(name)) return name;
      return `${optionalString(c, 'firstName')} ${optionalString(c, 'lastName')}`.trim();
    })
    .join(', ');
}

/** Map the item array of the Zotero API to {@link ZoteroItem}s. Entries with a blank `key` are dropped. Kotlin: `ZoteroItemParser.parse`. */
export function parseZoteroItems(body: string, library: ZoteroLibrary): ZoteroItem[] {
  const items: ZoteroItem[] = [];
  for (const raw of asArray(parseJson(body), 'items')) {
    const entry = asObject(raw, 'item');
    const key = optionalString(entry, 'key');
    const meta = optionalObject(entry, 'meta');
    const data = optionalObject(entry, 'data');
    const creatorSummary = optionalString(meta, 'creatorSummary');
    const creators = data.creators === undefined ? [] : asArray(data.creators, 'creators');
    const itemType = optionalString(data, 'itemType');
    const title = optionalString(data, 'title');
    const date = optionalString(data, 'date');
    const doi = optionalString(data, 'DOI');
    const summary = isBlank(creatorSummary) ? summarizeCreators(creators) : creatorSummary;
    if (isBlank(key)) continue;
    items.push({ key, itemType, title, creatorSummary: summary, date, doi, library });
  }
  return items;
}

/** Map the collection array to `[key, name]` pairs, dropping entries with a blank key. Kotlin: `ZoteroCollectionParser.parse`. */
export function parseZoteroCollections(body: string): [string, string][] {
  const result: [string, string][] = [];
  for (const raw of asArray(parseJson(body), 'collections')) {
    const entry = asObject(raw, 'collection');
    const key = optionalString(entry, 'key');
    const name = optionalString(optionalObject(entry, 'data'), 'name');
    if (!isBlank(key)) result.push([key, name]);
  }
  return result;
}

function groupEntry(raw: Json): [string, string] | undefined {
  const entry = asObject(raw, 'group');
  const id = entry.id === undefined ? 0 : entry.id;
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    throw new ZoteroParseError("Field 'id' must be an integer.");
  }
  const name = optionalString(optionalObject(entry, 'data'), 'name');
  return id === 0 ? undefined : [String(id), name];
}

/** Map the group array to `[id, name]` pairs; an entry without an id (or id 0) is dropped. Kotlin: `ZoteroGroupParser.parseList`. */
export function parseZoteroGroupList(body: string): [string, string][] {
  const result: [string, string][] = [];
  for (const raw of asArray(parseJson(body), 'groups')) {
    const group = groupEntry(raw);
    if (group) result.push(group);
  }
  return result;
}

/** Map one group object to `[id, name]`, or `undefined` when it does not parse or has no id. Kotlin: `ZoteroGroupParser.parseSingle`. */
export function parseZoteroGroup(body: string): [string, string] | undefined {
  try {
    return groupEntry(parseJson(body));
  } catch {
    return undefined;
  }
}
