import {
  type ApproveDiffOptions,
  type ConfirmOptions,
  type InputOptions,
  type NotifyOptions,
  type Operation,
  type PickItem,
  type PickOptions,
  type Progress,
  type ProgressStep,
  CancellationTokenSource,
  type Prompts,
  type ReviewRequest,
  type ReviewResult,
  type WithProgressOptions,
} from '../contracts';

function settle<T>(work: () => T): Promise<T> {
  try {
    return Promise.resolve(work());
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

export type PromptMethod =
  'confirm' | 'pick' | 'pickMany' | 'input' | 'notify' | 'review' | 'approveDiff' | 'withProgress';

/** One call a service made to {@link Prompts}. */
export interface PromptCall {
  method: PromptMethod;
  /** The first argument of the call (the options, items or request). */
  args: unknown;
  /** The answer that was given (not set for `withProgress`). */
  answer?: unknown;
}

type Answer<T, A extends unknown[]> = T | ((...args: A) => T);

/** What `withProgress` showed, for assertions. */
export interface ProgressRecord {
  options: WithProgressOptions;
  reports: ProgressStep[];
  /** Cancel the operation as the user pressing the cancel button would. */
  cancel(): void;
  readonly cancelled: boolean;
}

/**
 * A {@link Prompts} that answers from a script and records every call. Queue answers per method with the
 * `will*` methods; each answer is used once, in order. A prompt with no queued answer throws, so a test
 * does not pass because a question went unnoticed. Call `lenient()` to answer unscripted prompts with the
 * safe default (no, nothing, dismissed) instead.
 */
export class ScriptedPrompts implements Prompts {
  readonly calls: PromptCall[] = [];
  readonly progress: ProgressRecord[] = [];
  private readonly queues = new Map<PromptMethod, Answer<unknown, never[]>[]>();
  private isLenient = false;

  lenient(): this {
    this.isLenient = true;
    return this;
  }

  private queue(method: PromptMethod, answer: Answer<unknown, never[]>): this {
    const list = this.queues.get(method) ?? [];
    list.push(answer);
    this.queues.set(method, list);
    return this;
  }

  willConfirm(answer: Answer<boolean, [ConfirmOptions]>): this {
    return this.queue('confirm', answer);
  }
  /** Answer the next `pick` with a value, `undefined` (dismiss), or a function that chooses from the items. */
  willPick<T = unknown>(
    answer: Answer<T | undefined, [readonly PickItem<T>[], PickOptions]>,
  ): this {
    return this.queue('pick', answer);
  }
  willPickMany<T = unknown>(
    answer: Answer<T[] | undefined, [readonly PickItem<T>[], PickOptions]>,
  ): this {
    return this.queue('pickMany', answer);
  }
  willInput(answer: Answer<string | undefined, [InputOptions]>): this {
    return this.queue('input', answer);
  }
  /** Answer the next `notify` with the id of the action to click, or `undefined` for none. */
  willNotify(answer: Answer<string | undefined, [NotifyOptions]>): this {
    return this.queue('notify', answer);
  }
  willReview(answer: Answer<ReviewResult | undefined, [ReviewRequest]>): this {
    return this.queue('review', answer);
  }
  willApproveDiff(answer: Answer<boolean, [ApproveDiffOptions]>): this {
    return this.queue('approveDiff', answer);
  }

  /** Calls of one method, oldest first. */
  callsOf(method: PromptMethod): PromptCall[] {
    return this.calls.filter((call) => call.method === method);
  }

  /** How many scripted answers have not been used. */
  get unusedAnswers(): number {
    let count = 0;
    for (const list of this.queues.values()) count += list.length;
    return count;
  }

  private answer<T>(method: PromptMethod, args: unknown[], safeDefault: T): T {
    const queue = this.queues.get(method);
    if (queue === undefined || queue.length === 0) {
      if (!this.isLenient) {
        this.calls.push({ method, args: args[0] });
        const name = `will${method.charAt(0).toUpperCase()}${method.slice(1)}`;
        throw new Error(
          `Unscripted prompt: ${method}(${JSON.stringify(args[0])}). Queue an answer with ${name}() or call lenient().`,
        );
      }
      this.calls.push({ method, args: args[0], answer: safeDefault });
      return safeDefault;
    }
    const queued = queue.shift();
    const answer =
      typeof queued === 'function' ? (queued as (...a: unknown[]) => T)(...args) : (queued as T);
    this.calls.push({ method, args: args[0], answer });
    return answer;
  }

  confirm(options: ConfirmOptions): Promise<boolean> {
    return settle(() => this.answer('confirm', [options], false));
  }
  pick<T>(items: readonly PickItem<T>[], options: PickOptions): Promise<T | undefined> {
    return settle(() => this.answer<T | undefined>('pick', [items, options], undefined));
  }
  pickMany<T>(items: readonly PickItem<T>[], options: PickOptions): Promise<T[] | undefined> {
    return settle(() => this.answer<T[] | undefined>('pickMany', [items, options], undefined));
  }
  input(options: InputOptions): Promise<string | undefined> {
    return settle(() => this.answer<string | undefined>('input', [options], undefined));
  }
  notify<A extends string = string>(options: NotifyOptions<A>): Promise<A | undefined> {
    return settle(() => this.answer<A | undefined>('notify', [options], undefined));
  }
  review(request: ReviewRequest): Promise<ReviewResult | undefined> {
    return settle(() => this.answer<ReviewResult | undefined>('review', [request], undefined));
  }
  approveDiff(options: ApproveDiffOptions): Promise<boolean> {
    return settle(() => this.answer('approveDiff', [options], false));
  }

  async withProgress<T>(
    options: WithProgressOptions,
    work: (operation: Operation) => Promise<T>,
  ): Promise<T> {
    const source = new CancellationTokenSource();
    const reports: ProgressStep[] = [];
    const progress: Progress<ProgressStep> = { report: (value) => void reports.push(value) };
    const record: ProgressRecord = {
      options,
      reports,
      cancel: () => source.cancel(),
      get cancelled() {
        return source.token.isCancellationRequested;
      },
    };
    this.progress.push(record);
    this.calls.push({ method: 'withProgress', args: options });
    try {
      return await work({ progress, token: source.token });
    } finally {
      source.dispose();
    }
  }
}
