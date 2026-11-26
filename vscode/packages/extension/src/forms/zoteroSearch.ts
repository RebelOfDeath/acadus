// The search quick pick for the Zotero library (the plugin's `ZoteroSearchDialog` wraps the references panel;
// the plan makes the search a quick pick and leaves the list to the Zotero view).
import type { ZoteroItem, ZoteroSearchResult } from '@acadus/core';

export interface ZoteroPickItem {
  key: string;
  label: string;
  description: string;
  detail: string;
  item: ZoteroItem;
}

/** One row of the pick for a search result: the title, then authors and year, then the library and DOI. */
export function zoteroPickItem(item: ZoteroItem): ZoteroPickItem {
  const meta = [item.creatorSummary, item.date].filter((part) => part !== '').join(', ');
  const where = [
    item.library.isGroup ? item.library.name : '',
    item.doi ? `doi:${item.doi}` : '',
    item.itemType,
  ]
    .filter((part) => part !== '')
    .join(' · ');
  return {
    key: `${item.library.id}:${item.key}`,
    label: item.title === '' ? '(untitled)' : item.title,
    description: meta,
    detail: where,
    item,
  };
}

/** What to show for a search result: the rows, or a message when the search failed or found nothing. */
export function zoteroRows(result: ZoteroSearchResult): {
  rows: ZoteroPickItem[];
  message?: string;
} {
  if (result.error) return { rows: [], message: result.error };
  if (result.items.length === 0) return { rows: [], message: 'No matching items.' };
  return { rows: result.items.map(zoteroPickItem) };
}
