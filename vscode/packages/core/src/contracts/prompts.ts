import type { Operation } from './progress';

/** How much a question weighs. The editor styles the dialog and its default button by it. */
export type PromptLevel =
  /** An ordinary question. */
  | 'normal'
  /** The answer starts something that spends money (model calls). The message must name the cost. */
  | 'cost'
  /** The answer deletes or overwrites data, runs code, or reaches outside the project. Default button is "cancel". */
  | 'danger';

export interface ConfirmOptions {
  title: string;
  message: string;
  /** Longer text under the message: what exactly will happen. */
  detail?: string;
  level?: PromptLevel;
  /** Label of the button that says yes. Default `OK`. */
  confirmLabel?: string;
  /** Label of the button that says no. Default `Cancel`. */
  cancelLabel?: string;
}

export interface PickItem<T> {
  /** What `pick` returns when the item is chosen. */
  value: T;
  label: string;
  description?: string;
  detail?: string;
  /** Preselected (`pickMany`) or highlighted (`pick`). */
  picked?: boolean;
}

export interface PickOptions {
  title: string;
  placeholder?: string;
}

export interface InputOptions {
  title: string;
  prompt?: string;
  placeholder?: string;
  /** The initial text. */
  value?: string;
  /** Hide the text, for a token or a key. */
  password?: boolean;
  /** Return an error message to refuse the text, or `undefined` to accept it. */
  validate?: (text: string) => string | undefined;
}

export type NotifyLevel = 'info' | 'warning' | 'error';

export interface NotifyAction<A extends string = string> {
  /** What `notify` resolves with when the button is clicked. A stable id, not the label. */
  id: A;
  label: string;
}

export interface NotifyOptions<A extends string = string> {
  level: NotifyLevel;
  message: string;
  detail?: string;
  actions?: readonly NotifyAction<A>[];
}

export interface WithProgressOptions {
  title: string;
  /** Show a cancel button. Cancelling cancels the `token` of the operation. Default true. */
  cancellable?: boolean;
  /** Where to show it: a notification (default) or the status bar. */
  location?: 'notification' | 'window';
}

/** One file in a {@link ReviewRequest}: what is there now and what is offered. Kotlin: `DiffCandidate`. */
export interface ReviewFile {
  /** Path relative to the project root, with `/`. */
  path: string;
  /** The content now. `null` means the file does not exist yet and the offer adds it. */
  current: string | null;
  /** The offered content. `null` means the offer removes the file. */
  incoming: string | null;
}

/** A set of files to review with per-hunk acceptance. Used by Overleaf conflicts, `.bib` conflicts, template migration, implementation review. */
export interface ReviewRequest {
  title: string;
  /** One or two sentences above the files. */
  summary?: string;
  files: readonly ReviewFile[];
  /** Label of the button that applies the accepted changes. Default `Apply Selected Changes`. */
  applyLabel?: string;
  /** Label of the button that closes without applying. Default `Discard`. */
  discardLabel?: string;
}

/** A contiguous change inside a file, with 1-based line numbers. */
export interface ReviewHunk {
  index: number;
  currentStartLine: number;
  currentLineCount: number;
  incomingStartLine: number;
  incomingLineCount: number;
  accepted: boolean;
}

/** The decision for one file. */
export interface ReviewFileDecision {
  path: string;
  /**
   * The final content: the current content when nothing was accepted, the incoming content when all was,
   * a mix for a partial accept. `null` deletes the file. This is what the caller writes; it is the
   * authoritative result (Kotlin: `PartialAcceptDiffPanel.results()`).
   */
  content: string | null;
  /** The hunks and which were accepted. Empty for a file that is added or removed as a whole. */
  hunks: readonly ReviewHunk[];
  /** For a file added or removed as a whole: whether the user accepted that. Equal to `content` differing from `current` otherwise. */
  accepted: boolean;
}

export interface ReviewResult {
  files: readonly ReviewFileDecision[];
}

export interface ApproveDiffOptions {
  title: string;
  /** The file the text comes from, relative to the project root, for an editor that names it. */
  path?: string;
  original: string;
  proposed: string;
  originalLabel?: string;
  proposedLabel?: string;
  approveLabel?: string;
  rejectLabel?: string;
}

/**
 * Everything that talks to the user. Replaces the IDE's dialogs (`Messages`, `MessageDialogBuilder`,
 * `DialogWrapper`), notifications (`NotificationGroupManager`) and background tasks (`Task.Backgroundable`).
 *
 * Rules:
 * - Services never show UI themselves. They call a method here and act on the answer, so tests can script
 *   the answers and the extension decides how to ask (quick pick, modal, webview).
 * - Methods resolve with `undefined` or `false` when the user dismisses; they do not reject for that.
 * - Do not `await` a `notify` when the next step does not depend on the answer: a notification the user
 *   ignores can stay open indefinitely.
 */
export interface Prompts {
  /** Ask a yes or no question. Resolves `false` for cancel and for dismissing. */
  confirm(options: ConfirmOptions): Promise<boolean>;
  /** Pick one item. `undefined` when dismissed. */
  pick<T>(items: readonly PickItem<T>[], options: PickOptions): Promise<T | undefined>;
  /** Pick any number of items. `undefined` when dismissed; an empty array means "none, confirmed". */
  pickMany<T>(items: readonly PickItem<T>[], options: PickOptions): Promise<T[] | undefined>;
  /** Ask for text. `undefined` when dismissed. */
  input(options: InputOptions): Promise<string | undefined>;
  /**
   * Show a message, with buttons if `actions` is given. Resolves with the `id` of the clicked action, or
   * `undefined` when none was clicked.
   */
  notify<A extends string = string>(options: NotifyOptions<A>): Promise<A | undefined>;
  /**
   * Show a diff of one or more files and let the user accept changes per hunk. `undefined` when the user
   * discards. Nothing is written by this call; the caller writes the returned contents.
   */
  review(request: ReviewRequest): Promise<ReviewResult | undefined>;
  /** Show two texts side by side and ask to approve the proposed one (an AI rewrite). */
  approveDiff(options: ApproveDiffOptions): Promise<boolean>;
  /**
   * Run `work` under a visible progress display. `work` receives the {@link Operation} to report to and to
   * poll for cancellation. Rejections of `work` pass through; cancelling does not reject by itself.
   */
  withProgress<T>(
    options: WithProgressOptions,
    work: (operation: Operation) => Promise<T>,
  ): Promise<T>;
}
