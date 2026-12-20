import type { WithCommon } from '../../protocol';

export interface ZLibrary {
  readonly id: string;
  readonly name: string;
  readonly isGroup: boolean;
}

export interface ZCollection {
  readonly key: string;
  readonly name: string;
  readonly parentKey: string | null;
  readonly libraryId: string;
}

/** A Zotero item with its library, as the view shows it and as the add commands take it. */
export interface ZItem {
  readonly key: string;
  readonly itemType: string;
  readonly title: string;
  readonly creatorSummary: string;
  readonly date: string;
  readonly doi: string;
  readonly libraryId: string;
  readonly libraryName: string;
  readonly libraryIsGroup: boolean;
}

export interface ZItems {
  readonly items: readonly ZItem[];
  /** More than the first 500 items exist. */
  readonly truncated: boolean;
  readonly error?: string;
}

export type TrackedStatus = 'ok' | 'modified' | 'deleted';

/** A reference Acadus tracks in the `.bib` file (parity item REF-30). */
export interface ZTracked {
  readonly zoteroKey: string;
  readonly citeKey: string;
  readonly title: string;
  readonly status: TrackedStatus;
  /** The library name, for references from a group library; empty otherwise. */
  readonly libraryName: string;
}

export interface ZTrackedList {
  /** The name of the first declared `.bib` file, or `the .bib file`. */
  readonly bibName: string;
  readonly entries: readonly ZTracked[];
  readonly conflictCount: number;
}

export type ZoteroProtocol = WithCommon<{
  requests: {
    loadLibraries: {
      params: void;
      result: { connected: boolean; detail: string; libraries: readonly ZLibrary[] };
    };
    loadCollections: { params: { library: ZLibrary }; result: readonly ZCollection[] };
    loadItems: { params: { library: ZLibrary; collection: ZCollection }; result: ZItems };
    search: { params: { library: ZLibrary; query: string }; result: ZItems };
    loadTracked: { params: void; result: ZTrackedList };
  };
  events: {
    /** Something changed on the host: reload the libraries and collections (`all`) or only the tracked list. */
    reload: { scope: 'all' | 'tracked' };
  };
  notifications: Record<string, never>;
}>;
