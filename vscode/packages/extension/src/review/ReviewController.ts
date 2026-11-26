import type { ReviewRequest, ReviewResult } from '@acadus/core';
import type {
  ReviewCommand,
  ReviewInit,
  ReviewLayout,
  ReviewProtocol,
} from '@acadus/webview-ui/review';
import type {
  NotificationHandlers,
  RequestHandlers,
  WithCommon,
} from '@acadus/webview-ui/protocol';
import type { WebviewLike } from '../views/messaging';
import { ViewController, type ControllerEnvironment } from '../views/ViewController';
import { ReviewSession } from './session';

export interface ReviewControllerOptions {
  readOnly: boolean;
  layout: ReviewLayout;
  /** Called when the user picks a layout, so the choice can be remembered. */
  onLayout?: (layout: ReviewLayout) => void;
  /** Called once with the outcome: the result, or `undefined` for a discard. */
  onFinish: (result: ReviewResult | undefined) => void;
}

/**
 * The host side of one review: answers the page over the shared protocol from a {@link ReviewSession} and
 * finishes the review once. It does not import the editor API, so tests drive it with a fake webview.
 */
export class ReviewController extends ViewController<ReviewProtocol> {
  readonly session: ReviewSession;
  private selectedFile = 0;
  private layout: ReviewLayout;
  private finished = false;

  constructor(
    webview: WebviewLike,
    env: ControllerEnvironment,
    readonly request: ReviewRequest,
    private readonly options: ReviewControllerOptions,
  ) {
    super(webview, env);
    this.session = new ReviewSession(request);
    this.layout = options.layout;
  }

  get isFinished(): boolean {
    return this.finished;
  }

  protected requests(): Omit<RequestHandlers<WithCommon<ReviewProtocol>>, 'command'> {
    return {
      expand: (p) => this.session.expand(p.file, p.currentStart, p.count),
      expandChange: (p) => this.session.expandChange(p.file, p.hunk),
      expandWhole: (p) => this.session.expandWhole(p.file),
    };
  }

  protected override notifications(): NotificationHandlers<WithCommon<ReviewProtocol>> {
    return {
      state: (payload) => {
        if (!this.finished) this.session.adopt(payload?.state);
      },
      select: (payload) => {
        const file = payload?.file;
        if (
          typeof file === 'number' &&
          Number.isInteger(file) &&
          file >= 0 &&
          file < this.session.fileCount
        ) {
          this.selectedFile = file;
        }
      },
      layout: (payload) => {
        const layout = payload?.layout;
        if (layout === 'inline' || layout === 'side-by-side') {
          this.layout = layout;
          this.options.onLayout?.(layout);
        }
      },
      apply: (payload) => this.apply(payload?.state),
      discard: () => this.discard(),
    };
  }

  protected async push(): Promise<void> {
    await this.endpoint.emit('init', this.init());
  }

  /** A command from the editor's title bar or keybindings. */
  command(command: ReviewCommand): void {
    if (!this.finished && this.endpoint) void this.endpoint.emit('command', { command });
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
