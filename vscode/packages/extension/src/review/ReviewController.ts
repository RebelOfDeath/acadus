import type { ReviewRequest, ReviewResult } from '@acadus/core';
import type {
  ReviewCommand,
  ReviewHostMessage,
  ReviewInit,
  ReviewLayout,
  ReviewWebviewMessage,
} from '@acadus/webview-ui/src/review/protocol';
import { ReviewSession } from './session';

export interface ReviewControllerOptions {
  readOnly: boolean;
  layout: ReviewLayout;
  /** Called when the user picks a layout, so the choice can be remembered. */
  onLayout?: (layout: ReviewLayout) => void;
  /** Called once with the outcome: the result, or `undefined` for a discard. */
  onFinish: (result: ReviewResult | undefined) => void;
  /** Send a message to the webview. */
  post: (message: ReviewHostMessage) => void;
}

/**
 * The host side of one review: answers the webview's messages from a {@link ReviewSession} and finishes the
 * review once. No editor API, so tests drive it with plain messages.
 */
export class ReviewController {
  readonly session: ReviewSession;
  private selectedFile = 0;
  private layout: ReviewLayout;
  private finished = false;

  constructor(
    readonly request: ReviewRequest,
    private readonly options: ReviewControllerOptions,
  ) {
    this.session = new ReviewSession(request);
    this.layout = options.layout;
  }

  get isFinished(): boolean {
    return this.finished;
  }

  handle(message: ReviewWebviewMessage): void {
    if (this.finished) return;
    switch (message.type) {
      case 'ready':
        this.options.post({ type: 'init', init: this.init() });
        break;
      case 'state':
        this.session.adopt(message.state);
        break;
      case 'select':
        if (
          Number.isInteger(message.file) &&
          message.file >= 0 &&
          message.file < this.session.fileCount
        ) {
          this.selectedFile = message.file;
        }
        break;
      case 'layout':
        if (message.layout === 'inline' || message.layout === 'side-by-side') {
          this.layout = message.layout;
          this.options.onLayout?.(message.layout);
        }
        break;
      case 'expand': {
        const expanded = this.session.expand(message.file, message.currentStart, message.count);
        if (expanded) {
          this.options.post({
            type: 'expanded',
            file: message.file,
            currentStart: message.currentStart,
            lines: expanded.lines,
            remaining: expanded.remaining,
          });
        }
        break;
      }
      case 'expandChange': {
        const expanded = this.session.expandChange(message.file, message.hunk);
        if (expanded) {
          this.options.post({
            type: 'expandedChange',
            file: message.file,
            hunk: message.hunk,
            ...expanded,
          });
        }
        break;
      }
      case 'expandWhole': {
        const expanded = this.session.expandWhole(message.file);
        if (expanded) this.options.post({ type: 'expandedWhole', file: message.file, ...expanded });
        break;
      }
      case 'apply':
        this.apply(message.state);
        break;
      case 'discard':
        this.discard();
        break;
    }
  }

  /** A command from the editor's title bar or keybindings. */
  command(command: ReviewCommand): void {
    if (!this.finished) this.options.post({ type: 'command', command });
  }

  /** Finish with the choices made so far. A read-only review has nothing to apply and discards. */
  apply(state?: unknown): void {
    if (this.finished) return;
    if (this.options.readOnly) {
      this.discard();
      return;
    }
    if (state !== undefined) this.session.adopt(state);
    this.finish(this.session.result());
  }

  discard(): void {
    this.finish(undefined);
  }

  private finish(result: ReviewResult | undefined): void {
    if (this.finished) return;
    this.finished = true;
    this.options.onFinish(result);
  }

  private init(): ReviewInit {
    const { request } = this;
    return {
      title: request.title,
      ...(request.summary !== undefined ? { summary: request.summary } : {}),
      applyLabel: request.applyLabel ?? 'Apply Selected Changes',
      discardLabel: request.discardLabel ?? 'Discard',
      readOnly: this.options.readOnly,
      files: this.session.fileViews(),
      state: this.session.state(),
      layout: this.layout,
      selectedFile: this.selectedFile,
    };
  }
}
