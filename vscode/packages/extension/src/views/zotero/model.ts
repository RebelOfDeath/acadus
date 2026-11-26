import type { BibConflict, TrackedReference, ZoteroItem } from '@acadus/core';
import type { ZItem, ZTracked } from '@acadus/webview-ui/views/zotero/protocol';

export function toZItem(item: ZoteroItem): ZItem {
  return {
    key: item.key,
    itemType: item.itemType,
    title: item.title,
    creatorSummary: item.creatorSummary,
    date: item.date,
    doi: item.doi,
    libraryId: item.library.id,
    libraryName: item.library.name,
    libraryIsGroup: item.library.isGroup,
  };
}

/** The item a view row stands for, with its library, for the add commands. */
export function fromZItem(item: ZItem): ZoteroItem {
  return {
    key: item.key,
    itemType: item.itemType,
    title: item.title,
    creatorSummary: item.creatorSummary,
    date: item.date,
    doi: item.doi,
    library: { id: item.libraryId, name: item.libraryName, isGroup: item.libraryIsGroup },
  };
}

/** The `title` of a BibTeX entry: braces dropped, whitespace collapsed. Kotlin: `ZoteroReferencesPanel` (regex on the last synced text). */
export function titleOfEntry(entry: string): string {
  const match = /\btitle\s*=\s*[{"](.+?)[}"]\s*,?\s*\n/is.exec(entry);
  return (match?.[1] ?? '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}

/** Tracked references sorted by cite key, each marked when the `.bib` entry changed or went away. */
export function trackedRows(
  tracked: readonly TrackedReference[],
  conflicts: readonly BibConflict[],
): ZTracked[] {
  const byKey = new Map(conflicts.map((c) => [c.citeKey, c.kind] as const));
  return [...tracked]
    .sort((a, b) => a.citeKey.localeCompare(b.citeKey))
    .map((ref) => {
      const kind = byKey.get(ref.citeKey);
      return {
        zoteroKey: ref.zoteroKey,
        citeKey: ref.citeKey,
        title: titleOfEntry(ref.lastSyncedEntryText),
        status:
          kind === 'MODIFIED_EXTERNALLY'
            ? 'modified'
            : kind === 'DELETED_EXTERNALLY'
              ? 'deleted'
              : 'ok',
        libraryName: ref.libraryIsGroup === true ? (ref.libraryName ?? '') : '',
      };
    });
}

/** `1 item`, `2 items`. */
export function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}
