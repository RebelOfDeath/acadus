import {
  isCancellation,
  type NotifyLevel,
  type Operation,
  type Prompts,
  throwIfCancelled,
} from '@acadus/core';

/** How a piece of background work ended. A cancelled one is not a failure and shows nothing. */
export type BackgroundOutcome<T> =
  | { readonly kind: 'done'; readonly value: T }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly message: string };

export function describeError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.length > 0 ? text : 'The operation failed.';
}

/**
 * Runs `work` under a cancellable progress notification (the counterpart of `Task.Backgroundable`). A person who
 * cancels gets `cancelled`, also when the work itself returned normally after the cancel. A failure that is not
 * a cancellation comes back as `failed` with the message of the error, and the caller decides how to show it.
 */
export async function background<T>(
  prompts: Prompts,
  title: string,
  work: (operation: Operation) => Promise<T>,
  options: { cancellable?: boolean } = {},
): Promise<BackgroundOutcome<T>> {
  try {
    return await prompts.withProgress(
      { title, cancellable: options.cancellable ?? true },
      async (operation): Promise<BackgroundOutcome<T>> => {
        const value = await work(operation);
        throwIfCancelled(operation.token);
        return { kind: 'done', value };
      },
    );
  } catch (error) {
    if (isCancellation(error)) return { kind: 'cancelled' };
    return { kind: 'failed', message: describeError(error) };
  }
}

/**
 * Notifications that share one title. The title goes in front of the message (`Literature Knowledge Base: ...`),
 * the way the editor shows one line of text. `notify` does not wait for the person to dismiss the message.
 */
export class TitledNotifier {
  constructor(
    private readonly prompts: Prompts,
    private readonly title: string,
  ) {}

  text(message: string): string {
    return `${this.title}: ${message}`;
  }

  /** Show a message and, when an action was offered and clicked, run it. Resolves when the message is gone. */
  notify(
    message: string,
    level: NotifyLevel = 'info',
    actions: readonly { id: string; label: string; run(): unknown }[] = [],
  ): Promise<void> {
    return this.prompts
      .notify({
        level,
        message: this.text(message),
        ...(actions.length > 0 ? { actions: actions.map(({ id, label }) => ({ id, label })) } : {}),
      })
      .then(async (chosen) => {
        if (chosen === undefined) return;
        try {
          await actions.find((action) => action.id === chosen)?.run();
        } catch (error) {
          await this.prompts.notify({ level: 'error', message: this.text(describeError(error)) });
        }
      });
  }
}
