// Which part of the Zotero account the search covers: a library (the personal one or a group) and, within it,
// the whole library or one collection (ACT-10).
import type { ZoteroCollection, ZoteroLibrary } from '@acadus/core';

export interface ScopeChoice<T> {
  value: T;
  label: string;
  description?: string;
}

/** The libraries as a pick: the personal library and the groups, with what each is as the description. */
export function libraryChoices(libraries: readonly ZoteroLibrary[]): ScopeChoice<ZoteroLibrary>[] {
  return libraries.map((library) => ({
    value: library,
    label: library.name,
    description: library.isGroup ? 'Group library' : 'Personal library',
  }));
}

/** The names from the top-level collection down to `collection`, joined with ` / `. A cycle in the data ends the walk. */
export function collectionPath(
  collection: ZoteroCollection,
  all: readonly ZoteroCollection[],
): string {
  const byKey = new Map(all.map((c) => [c.key, c]));
  const names = [collection.name];
  const seen = new Set([collection.key]);
  let parent = collection.parentKey === null ? undefined : byKey.get(collection.parentKey);
  while (parent && !seen.has(parent.key)) {
    names.unshift(parent.name);
    seen.add(parent.key);
    parent = parent.parentKey === null ? undefined : byKey.get(parent.parentKey);
  }
  return names.join(' / ');
}

/** `undefined` means the whole library. */
export type CollectionScope = ZoteroCollection | undefined;

/** "All items" first, then the collections by their path, so children sit under their parent. */
export function collectionChoices(
  collections: readonly ZoteroCollection[],
): ScopeChoice<CollectionScope>[] {
  const rows = collections.map((collection) => ({
    value: collection,
    label: collectionPath(collection, collections),
  }));
  rows.sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  return [
    { value: undefined, label: 'All items', description: 'Search the whole library' },
    ...rows.map((row) => ({ ...row, description: 'Collection' })),
  ];
}
