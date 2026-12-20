import { createInterface } from 'node:readline/promises';
import type { Writable } from 'node:stream';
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
  type ReviewRequest,
  type ReviewResult,
  type WithProgressOptions,
} from '@acadus/core';

export interface CliPromptsOptions {
  /** Where messages and progress go. Never stdout: the MCP server speaks its protocol there. */
  output: Writable;
  /** Questions are asked on the terminal when this is true. Otherwise every question is answered "no". */
  interactive: boolean;
  /** Answer every confirmation "yes" without asking (`--yes`). */
  assumeYes?: boolean;
  /** Cancellation of long work (Ctrl-C). */
  token?: CancellationToken;
  /** Show progress lines. */
  progress?: boolean;
  /** Where a question goes when the host has another way to ask (an MCP client). Checked first. */
  ask?: (options: ConfirmOptions) => Promise<boolean> | undefined;
}

/**
 * {@link Prompts} for a terminal. A command line has no dialogs: a confirmation is a question on stderr when
 * a person is at the keyboard and "no" otherwise, and the pickers, review panels and diff approvals of the
 * IDEs have no counterpart and report "dismissed".
 */
export class CliPrompts implements Prompts {
  constructor(private readonly options: CliPromptsOptions) {}

  async confirm(options: ConfirmOptions): Promise<boolean> {
    if (this.options.assumeYes) return true;
    const asked = this.options.ask?.(options);
    if (asked !== undefined) return await asked;
    if (!this.options.interactive) return false;
    const rl = createInterface({ input: process.stdin, output: this.options.output });
    try {
      const answer = await rl.question(
        `${options.title}\n${options.message}${options.detail ? `\n${options.detail}` : ''}\nContinue? [y/N] `,
      );
      return /^y(es)?$/i.test(answer.trim());
    } finally {
      rl.close();
    }
  }

  pick<T>(_items: readonly PickItem<T>[], _options: PickOptions): Promise<T | undefined> {
    return Promise.resolve(undefined);
  }

  pickMany<T>(_items: readonly PickItem<T>[], _options: PickOptions): Promise<T[] | undefined> {
    return Promise.resolve(undefined);
  }

  input(_options: InputOptions): Promise<string | undefined> {
    return Promise.resolve(undefined);
  }

  notify<A extends string = string>(options: NotifyOptions<A>): Promise<A | undefined> {
    const label = options.level === 'info' ? '' : `${options.level}: `;
    const detail = options.detail ? ` ${options.detail}` : '';
    this.options.output.write(`${label}${options.message}${detail}\n`);
    return Promise.resolve(undefined);
  }

  review(_request: ReviewRequest): Promise<ReviewResult | undefined> {
    return Promise.resolve(undefined);
  }

  approveDiff(_options: ApproveDiffOptions): Promise<boolean> {
    return Promise.resolve(false);
  }

  withProgress<T>(
    options: WithProgressOptions,
    work: (operation: Operation) => Promise<T>,
  ): Promise<T> {
    const { output, token } = this.options;
    const show = this.options.progress === true;
    if (show) output.write(`${options.title}\n`);
    let last = '';
    const operation: Operation = {
      progress: {
        report: (step) => {
          if (!show) return;
          const line = [step.message, step.detail].filter(Boolean).join(' ');
          if (line && line !== last) {
            last = line;
            output.write(`  ${line}\n`);
          }
        },
      },
      token: token ?? NEVER,
    };
    return work(operation);
  }
}

const NEVER: CancellationToken = {
  isCancellationRequested: false,
  onCancellationRequested: () => ({ dispose() {} }),
};
