// Messages between the extension host and the review editor webview, and the data they carry.
// Types only: the extension imports this file for its own type checks, so it may not use DOM types.
// E4's shared protocol (src/protocol/) replaces the envelope when it lands; the payloads stay.

/** What the offer does to a file. */
export type ReviewFileKind =
  /** The file does not exist yet and the offer adds it. */
  | 'added'
  /** The offer removes the file. */
  | 'removed'
  /** Both sides exist and differ. Reviewed per hunk. */
  | 'modified'
  /** Both sides exist and are equal. Nothing to review. */
  | 'identical'
  /** A side contains NUL characters. Shown as not reviewable; the file keeps its current state. */
  | 'binary';

/** An unusual line ending. Absent for the ending that dominates the file. */
export type LineEnding = 'CRLF' | 'CR' | 'LF' | 'none';

/** One displayed line: its text without terminator and, when unusual, its ending. */
export interface LineView {
  t: string;
  e?: LineEnding;
}

export type DiffBlock =
  /** Unchanged lines shown for context. Line numbers are 1-based. */
  | { kind: 'equal'; currentStart: number; incomingStart: number; lines: LineView[] }
  /** A run of unchanged lines that is not sent. `expand` asks for it. */
  | { kind: 'hidden'; currentStart: number; incomingStart: number; count: number }
  /** One hunk. A side with more lines than the host sends has `more*` set; `expandChange` asks for all. */
  | {
      kind: 'change';
      hunk: number;
      currentStart: number;
      incomingStart: number;
      current: LineView[];
      incoming: LineView[];
      moreCurrent: number;
      moreIncoming: number;
      /** The lines differ only in their line endings. */
      eolOnly: boolean;
    };

export interface ReviewFileView {
  /** Position in the request. */
  id: number;
  path: string;
  kind: ReviewFileKind;
  /** `[+]`, `[-]` or `[~]` as in the plugin's list; empty for identical and binary files. */
  prefix: string;
  currentLineCount: number;
  incomingLineCount: number;
  hunkCount: number;
  /** The exact diff was too large; the differing part is one hunk. */
  coarse: boolean;
  /** Line endings of the two sides when their dominant endings differ, for example `CRLF` and `LF`. */
  endings?: { current: LineEnding; incoming: LineEnding };
  /** For `modified` files. */
  blocks: DiffBlock[];
  /** For `added` and `removed` files: the content that is added or deleted. */
  whole?: { label: string; lines: LineView[]; more: number };
}

/** The choices made so far. */
export interface FileState {
  /** One flag per hunk of a modified file. */
  hunks: boolean[];
  /** The checkbox of an added or removed file. */
  whole: boolean;
}

export type ReviewLayout = 'side-by-side' | 'inline';

export interface ReviewInit {
  title: string;
  summary?: string;
  applyLabel: string;
  discardLabel: string;
  /** No accept controls and no Apply button: the files are shown for reading. */
  readOnly: boolean;
  files: ReviewFileView[];
  state: FileState[];
  layout: ReviewLayout;
  selectedFile: number;
}

export type ReviewCommand =
  'nextHunk' | 'previousHunk' | 'toggleLayout' | 'acceptHunk' | 'rejectHunk';

/** Host to webview. */
export type ReviewHostMessage =
  | { type: 'init'; init: ReviewInit }
  | { type: 'command'; command: ReviewCommand }
  | { type: 'expanded'; file: number; currentStart: number; lines: LineView[]; remaining: number }
  | {
      type: 'expandedChange';
      file: number;
      hunk: number;
      current: LineView[];
      incoming: LineView[];
    }
  | { type: 'expandedWhole'; file: number; lines: LineView[]; more: number };

/** Webview to host. */
export type ReviewWebviewMessage =
  | { type: 'ready' }
  | { type: 'state'; state: FileState[] }
  | { type: 'select'; file: number }
  | { type: 'layout'; layout: ReviewLayout }
  | { type: 'expand'; file: number; currentStart: number; incomingStart: number; count: number }
  | { type: 'expandChange'; file: number; hunk: number }
  | { type: 'expandWhole'; file: number }
  | { type: 'apply'; state: FileState[] }
  | { type: 'discard' };
