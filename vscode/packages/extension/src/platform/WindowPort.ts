import type { CancellationToken } from '@acadus/core';

/** One button of a message. `closes` marks the item the editor uses for Escape (modal messages). */
export interface MessageButton {
  readonly title: string;
  readonly closes?: boolean;
}

export type MessageSeverity = 'info' | 'warning' | 'error';

export interface MessageRequest {
  readonly severity: MessageSeverity;
  readonly message: string;
  readonly modal: boolean;
  /** Only for modal messages. */
  readonly detail?: string;
  readonly buttons: readonly MessageButton[];
}

export interface QuickPickEntry {
  readonly label: string;
  readonly description?: string;
  readonly detail?: string;
  readonly picked?: boolean;
  /** Index into the caller's items. */
  readonly index: number;
}

export interface QuickPickRequest {
  readonly title: string;
  readonly placeholder?: string;
  readonly canPickMany: boolean;
  readonly entries: readonly QuickPickEntry[];
}

export interface InputRequest {
  readonly title: string;
  readonly prompt?: string;
  readonly placeholder?: string;
  readonly value?: string;
  readonly password: boolean;
  readonly validate?: (text: string) => string | undefined;
}

export interface ProgressRequest {
  readonly title: string;
  readonly cancellable: boolean;
  readonly location: 'notification' | 'window';
}

export interface ProgressReport {
  readonly message?: string;
  readonly increment?: number;
}

export interface ReviewFileView {
  readonly path: string;
  readonly current: string | null;
  readonly incoming: string | null;
}

/**
 * The window operations that {@link EditorPrompts} uses. The extension implements them over `vscode.window`;
 * unit tests implement them with a script, so the rules (button order, default button, modal or not) are
 * tested without an editor.
 */
export interface WindowPort {
  /** Show a message. Resolves with the title of the clicked button, or `undefined`. */
  showMessage(request: MessageRequest): Promise<string | undefined>;
  /** Resolves with the chosen entries' indexes, or `undefined` when dismissed. */
  showQuickPick(request: QuickPickRequest): Promise<readonly number[] | undefined>;
  showInput(request: InputRequest): Promise<string | undefined>;
  withProgress<T>(
    request: ProgressRequest,
    work: (report: (value: ProgressReport) => void, token: CancellationToken) => Promise<T>,
  ): Promise<T>;
  /** Open a diff editor for two texts. Resolves when it is shown. The panel stays open. */
  showDiff(title: string, original: DiffText, proposed: DiffText): Promise<void>;
  /** Write a line to the Acadus log (every notification goes there, XC-01). */
  log(level: 'info' | 'warn' | 'error', message: string): void;
}

export interface DiffText {
  readonly label: string;
  readonly text: string;
  /** File name hint for syntax highlighting. */
  readonly fileName?: string;
}
