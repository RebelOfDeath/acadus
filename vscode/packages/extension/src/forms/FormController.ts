import type { FormHostMessage, FormWebviewMessage } from '@acadus/webview-ui/src/forms/protocol';
import type { FormInit } from '@acadus/webview-ui/src/forms/types';

/** What a form may ask the extension for. The result goes back to the form as JSON. */
export type FormHandlers = Record<string, (args: unknown) => unknown>;

export interface FormControllerOptions {
  handlers?: FormHandlers;
  post: (message: FormHostMessage) => void;
  /** Called once: with the submitted values, or `undefined` for cancel. */
  onFinish: (values: unknown) => void;
}

/** The host side of one form webview. No editor API, so tests drive it with plain messages. */
export class FormController {
  private finished = false;

  constructor(
    private readonly init: FormInit,
    private readonly options: FormControllerOptions,
  ) {}

  get isFinished(): boolean {
    return this.finished;
  }

  handle(message: FormWebviewMessage): void {
    if (this.finished) return;
    switch (message.type) {
      case 'ready':
        this.options.post({ type: 'init', init: this.init });
        break;
      case 'submit':
        this.finish(message.values);
        break;
      case 'cancel':
        this.finish(undefined);
        break;
      case 'request':
        void this.answer(message.id, message.name, message.args);
        break;
    }
  }

  /** The panel became visible again. Forms that show state of the disk read it anew. */
  refresh(): void {
    if (!this.finished) this.options.post({ type: 'event', name: 'refresh' });
  }

  cancel(): void {
    this.finish(undefined);
  }

  private async answer(id: number, name: string, args: unknown): Promise<void> {
    const handler = this.options.handlers?.[name];
    if (!handler) {
      this.options.post({ type: 'response', id, error: `Unknown request: ${name}` });
      return;
    }
    try {
      const result = await handler(args);
      if (!this.finished) this.options.post({ type: 'response', id, result });
    } catch (error) {
      if (!this.finished) {
        this.options.post({
          type: 'response',
          id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  private finish(values: unknown): void {
    if (this.finished) return;
    this.finished = true;
    this.options.onFinish(values);
  }
}
