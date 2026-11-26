import type * as vscode from 'vscode';
import type { Logger } from '@acadus/core';
import type { PdfBackend } from './PdfBackend';
import type { ViewStateStore } from './ViewStateStore';
import type { ViewerSession } from './ViewerSession';

/** The settings the viewer reads and writes. The extension implements it over VS Code configuration. */
export interface PdfSettings {
  /** `acadus.pdf.followCaret`: forward SyncTeX follows the caret. */
  followCaret(): boolean;
  setFollowCaret(value: boolean): Promise<void>;
  /** `acadus.pdf.openPreviewAutomatically`. */
  openPreviewAutomatically(): boolean;
}

/** The backend that serves a path: one per workspace folder. */
export interface BackendProvider {
  forPath(fsPath: string): PdfBackend;
  /** Backends created so far. */
  all(): PdfBackend[];
}

/** Everything a viewer session and the commands share. */
export interface PdfContext {
  readonly extensionUri: vscode.Uri;
  readonly log: Logger;
  readonly settings: PdfSettings;
  readonly backends: BackendProvider;
  readonly viewStates: ViewStateStore;
  readonly sessions: Set<ViewerSession>;
  /** The `.tex` editor that was active last: the command runs from the PDF toolbar, where no text editor is active. */
  lastTexEditor: vscode.TextEditor | undefined;
  /** Time of the last inverse jump; follow-the-caret ignores the caret move it causes. */
  lastInverseAt: number;
  /** Whether the first-use hint (MAN-61) was dismissed. */
  hintDismissed(): boolean;
  dismissHint(): void;
  /** The viewers of a PDF. Paths are compared by real path: SyncTeX names `/private/tmp/x` where the editor has `/tmp/x`. */
  sessionsFor(pdfPath: string): Promise<ViewerSession[]>;
  /** Compile the manuscript of the folder that holds `fsPath`. Single flight. */
  compile(fsPath: string): Promise<void>;
  /** Run a forward lookup for the caret of the active `.tex` editor and show it in the viewers. */
  forwardSyncActive(): Promise<void>;
  toggleFollowCaret(): Promise<void>;
}
