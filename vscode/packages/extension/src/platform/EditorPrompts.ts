import {
  type ApproveDiffOptions,
  type CancellationToken,
  type ConfirmOptions,
  type InputOptions,
  type NotifyOptions,
  type Operation,
  type PickItem,
  type PickOptions,
  type Prompts,
  type ReviewFileDecision,
  type ReviewRequest,
  type ReviewResult,
  type WithProgressOptions,
} from '@acadus/core';
import type { MessageButton, MessageSeverity, WindowPort } from './WindowPort';

/** How a progress step becomes the text next to the progress title. */
export function progressText(step: { message?: string; detail?: string }): string | undefined {
  const { message, detail } = step;
  if (message && detail) return `${message} (${detail})`;
  return message ?? detail;
}

/** The modal text for a confirmation: the title as the headline, the question and the detail below it. */
export function confirmationText(options: ConfirmOptions): { message: string; detail?: string } {
  const detail = [options.message, options.detail].filter((part) => part && part.length > 0);
  return {
    message: options.title,
    ...(detail.length > 0 ? { detail: detail.join('\n\n') } : {}),
  };
}

/**
 * A notification's text: the message, then the detail as a second sentence. A toast shows one paragraph and
 * drops line breaks, so the two are joined with a full stop after the message (unless it already ends with
 * punctuation) and a space.
 */
export function notificationText(options: { message: string; detail?: string }): string {
  const detail = options.detail?.trim();
  if (!detail) return options.message;
  const message = options.message.trimEnd();
  const stop = /[.!?:]$/.test(message) ? '' : '.';
  return `${message}${stop} ${detail}`;
}

/**
 * {@link Prompts} for the editor, over a {@link WindowPort}. Rules:
 *
 * - `confirm` is a modal. Level `normal` uses an information icon, `cost` and `danger` a warning icon. For
 *   `danger` the cancel button is listed first, so it is the default one (decision: a destructive
 *   confirmation must not be answered by pressing Enter).
 * - `pick` and `pickMany` are quick picks. `pickMany` resolves `[]` when the user accepts none.
 * - `notify` shows a notification with action buttons and resolves with the id of the clicked action. An
 *   action whose id is `command:<id>` also runs that editor command when it is clicked (only commands of
 *   Acadus, `acadus.*`), which lets core offer a button such as "Open Acadus Settings" without a command seam.
 * - `approveDiff` opens the review editor with the one change when it is plugged in (nothing modal, so the
 *   user can scroll and compare), and otherwise the editor's diff view with a modal question.
 * - `review` opens the review editor (`setReviewer`, plugged in by `src/review`). Until one is set, a temporary
 *   fallback opens a diff per file and asks to accept all changes or discard.
 * - `withProgress` shows a notification (or the status bar) and passes a cancellation token to the work.
 */
export class EditorPrompts implements Prompts {
  private reviewer: ((request: ReviewRequest) => Promise<ReviewResult | undefined>) | undefined;

  /**
   * `runCommand` runs an editor command for a `command:` action; without it such a click only resolves the id.
   */
  constructor(
    private readonly window: WindowPort,
    private readonly runCommand?: (command: string) => PromiseLike<unknown> | void,
  ) {}

  /** Plug in the review editor (`undefined` restores the fallback). Called by the review feature on activation. */
  setReviewer(
    reviewer: ((request: ReviewRequest) => Promise<ReviewResult | undefined>) | undefined,
  ): void {
    this.reviewer = reviewer;
  }

  async confirm(options: ConfirmOptions): Promise<boolean> {
    const level = options.level ?? 'normal';
    const confirmLabel = options.confirmLabel ?? 'OK';
    const cancelLabel = options.cancelLabel ?? 'Cancel';
    const buttons: MessageButton[] =
      level === 'danger'
        ? [{ title: cancelLabel, closes: true }, { title: confirmLabel }]
        : [{ title: confirmLabel }, { title: cancelLabel, closes: true }];
    const text = confirmationText(options);
    const answer = await this.window.showMessage({
      severity: level === 'normal' ? 'info' : 'warning',
      modal: true,
      message: text.message,
      ...(text.detail ? { detail: text.detail } : {}),
      buttons,
    });
    return answer === confirmLabel && answer !== cancelLabel;
  }

  async pick<T>(items: readonly PickItem<T>[], options: PickOptions): Promise<T | undefined> {
    const chosen = await this.window.showQuickPick({
      title: options.title,
      ...(options.placeholder ? { placeholder: options.placeholder } : {}),
      canPickMany: false,
      entries: items.map((item, index) => entry(item, index)),
    });
    const index = chosen?.[0];
    return index === undefined ? undefined : items[index]?.value;
  }

  async pickMany<T>(items: readonly PickItem<T>[], options: PickOptions): Promise<T[] | undefined> {
    const chosen = await this.window.showQuickPick({
      title: options.title,
      ...(options.placeholder ? { placeholder: options.placeholder } : {}),
      canPickMany: true,
      entries: items.map((item, index) => entry(item, index)),
    });
    if (chosen === undefined) return undefined;
    return chosen.flatMap((index) => (items[index] ? [items[index].value] : []));
  }

  input(options: InputOptions): Promise<string | undefined> {
    return this.window.showInput({
      title: options.title,
      ...(options.prompt !== undefined ? { prompt: options.prompt } : {}),
      ...(options.placeholder !== undefined ? { placeholder: options.placeholder } : {}),
      ...(options.value !== undefined ? { value: options.value } : {}),
      password: options.password ?? false,
      ...(options.validate ? { validate: options.validate } : {}),
    });
  }

  async notify<A extends string = string>(options: NotifyOptions<A>): Promise<A | undefined> {
    const severity: MessageSeverity =
      options.level === 'error' ? 'error' : options.level === 'warning' ? 'warning' : 'info';
    const message = notificationText(options);
    this.window.log(options.level === 'warning' ? 'warn' : options.level, message);
    const actions = options.actions ?? [];
    const answer = await this.window.showMessage({
      severity,
      modal: false,
      message,
      buttons: actions.map((action) => ({ title: action.label })),
    });
    if (answer === undefined) return undefined;
    const id = actions.find((action) => action.label === answer)?.id;
    if (id !== undefined) await this.runActionCommand(id);
    return id;
  }

  /** A click on a `command:acadus.<name>` action runs that command. A failing command is logged, not thrown. */
  private async runActionCommand(id: string): Promise<void> {
    const prefix = 'command:';
    if (!this.runCommand || !id.startsWith(prefix)) return;
    const command = id.slice(prefix.length);
    if (!/^acadus\.[A-Za-z0-9.]+$/.test(command)) return;
    try {
      await this.runCommand(command);
    } catch (error) {
      this.window.log('error', `The command ${command} failed: ${String(error)}`);
    }
  }

  async approveDiff(options: ApproveDiffOptions): Promise<boolean> {
    const approve = options.approveLabel ?? 'Approve';
    const reject = options.rejectLabel ?? 'Reject';
    if (this.reviewer) {
      // The texts get a final line break so the review editor shows one changed line, not a missing newline.
      const incoming = `${options.proposed}\n`;
      const result = await this.reviewer({
        title: options.title,
        summary:
          'Acadus proposes this wording because numbers in the sentence changed. Accept the change and apply it, or discard it to keep the current text.',
        files: [{ path: options.path ?? 'text.tex', current: `${options.original}\n`, incoming }],
        applyLabel: approve,
        discardLabel: reject,
      });
      return result?.files[0]?.content === incoming;
    }
    await this.window.showDiff(
      options.title,
      { label: options.originalLabel ?? 'Current', text: options.original, fileName: 'text.tex' },
      { label: options.proposedLabel ?? 'Proposed', text: options.proposed, fileName: 'text.tex' },
    );
    const answer = await this.window.showMessage({
      severity: 'info',
      modal: true,
      message: options.title,
      detail:
        'Compare the two versions in the diff editor, then approve or reject the proposed text.',
      buttons: [{ title: approve }, { title: reject, closes: true }],
    });
    return answer === approve;
  }

  async review(request: ReviewRequest): Promise<ReviewResult | undefined> {
    if (this.reviewer) return await this.reviewer(request);
    const changed = request.files.filter((file) => file.current !== file.incoming);
    for (const file of changed) {
      await this.window.showDiff(
        `${request.title}: ${file.path}`,
        { label: 'Current', text: file.current ?? '', fileName: file.path },
        { label: 'Offered', text: file.incoming ?? '', fileName: file.path },
      );
    }
    const apply = request.applyLabel ?? 'Accept All Changes';
    const discard = request.discardLabel ?? 'Discard';
    const count = changed.length;
    const answer = await this.window.showMessage({
      severity: 'info',
      modal: true,
      message: request.title,
      detail: [
        request.summary,
        count === 0
          ? 'There is nothing to change.'
          : `${count} file${count === 1 ? '' : 's'} with changes are open in diff editors.`,
        'Choosing per change is not available yet; you can accept all of them or discard them.',
      ]
        .filter((line): line is string => Boolean(line))
        .join('\n\n'),
      buttons: [{ title: apply }, { title: discard, closes: true }],
    });
    if (answer !== apply) return undefined;
    const files: ReviewFileDecision[] = request.files.map((file) => ({
      path: file.path,
      content: file.incoming,
      hunks: [],
      accepted: file.current !== file.incoming,
    }));
    return { files };
  }

  withProgress<T>(
    options: WithProgressOptions,
    work: (operation: Operation) => Promise<T>,
  ): Promise<T> {
    return this.window.withProgress(
      {
        title: options.title,
        cancellable: options.cancellable ?? true,
        location: options.location ?? 'notification',
      },
      (report, token: CancellationToken) =>
        work({
          token,
          progress: {
            report: (step) => {
              const message = progressText(step);
              report({
                ...(message !== undefined ? { message } : {}),
                ...(step.increment !== undefined ? { increment: step.increment } : {}),
              });
            },
          },
        }),
    );
  }
}

function entry<T>(item: PickItem<T>, index: number) {
  return {
    label: item.label,
    ...(item.description !== undefined ? { description: item.description } : {}),
    ...(item.detail !== undefined ? { detail: item.detail } : {}),
    ...(item.picked ? { picked: true } : {}),
    index,
  };
}
