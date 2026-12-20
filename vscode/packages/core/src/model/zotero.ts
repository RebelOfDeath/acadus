/** A library the connected Zotero account can see. Kotlin: `ZoteroLibrary` in `model/ZoteroModel.kt`. */
export interface ZoteroLibrary {
  id: string;
  name: string;
  isGroup: boolean;
}

/** The personal library. Kotlin: `ZoteroLibrary.personal()`. */
export const PERSONAL_ZOTERO_LIBRARY: ZoteroLibrary = {
  id: '0',
  name: 'My Library',
  isGroup: false,
};

/** One search result item, mapped from the Zotero API's item JSON. Kotlin: `ZoteroItem`. */
export interface ZoteroItem {
  key: string;
  itemType: string;
  title: string;
  creatorSummary: string;
  date: string;
  doi: string;
  library: ZoteroLibrary;
}

/** Kotlin: `ZoteroSearchResult`. */
export interface ZoteroSearchResult {
  items: ZoteroItem[];
  error?: string | null;
}

/** Kotlin: `ZoteroConnectionResult`. */
export interface ZoteroConnectionResult {
  connected: boolean;
  detail: string;
}

/** One node of the Zotero collection tree; `parentKey` is null for a top-level collection. Kotlin: `ZoteroCollection`. */
export interface ZoteroCollection {
  key: string;
  name: string;
  parentKey: string | null;
  library: ZoteroLibrary;
}

/** Kotlin: `ZoteroCollectionItemsResult`. */
export interface ZoteroCollectionItemsResult {
  items: ZoteroItem[];
  truncated: boolean;
  error?: string | null;
}

/** One `@type{key, ...}` block of a `.bib` file, kept raw so untouched entries round-trip byte for byte. Kotlin: `BibEntry`. */
export interface BibEntry {
  type: string;
  citeKey: string;
  rawText: string;
}

/**
 * A Zotero item Acadus has added to the project's `.bib` file, one element of
 * `.acadus/zotero-references.json`. `lastSyncedEntryText` is the raw entry text as of the last clean
 * sync. Defaults when absent: `libraryId` "0", `libraryIsGroup` false, `libraryName` "My Library".
 * Extra keys must be kept (decision L1, REF-11). Kotlin: `TrackedReference`.
 */
export interface TrackedReference {
  zoteroKey: string;
  citeKey: string;
  lastSyncedEntryText: string;
  libraryId?: string;
  libraryIsGroup?: boolean;
  libraryName?: string;
}

/** Kotlin: `BibConflictKind`. */
export type BibConflictKind = 'MODIFIED_EXTERNALLY' | 'DELETED_EXTERNALLY';

/** A tracked reference whose `.bib` entry no longer matches what Acadus wrote. `currentText` is null when the entry was deleted. Kotlin: `BibConflict`. */
export interface BibConflict {
  citeKey: string;
  kind: BibConflictKind;
  trackedText: string;
  currentText: string | null;
}

/** Kotlin: `BibSyncOutcome`. `needsConflictResolution` defaults to false. */
export interface BibSyncOutcome {
  success: boolean;
  message: string;
  needsConflictResolution: boolean;
}
