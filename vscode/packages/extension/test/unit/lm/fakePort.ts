import { Emitter, type CancellationToken } from '@acadus/core';
import {
  type LanguageModelInfo,
  type LanguageModelPort,
  type LanguageModelRequest,
} from '../../../src/lm/LanguageModelPort';

/** A scripted {@link LanguageModelPort}. `chunks` stream in order; set `error` to throw after them; `hang` never ends. */
export class FakePort implements LanguageModelPort {
  models: LanguageModelInfo[] = [{ id: 'm1', name: 'Model One', vendor: 'copilot', family: 'fam' }];
  chunks: string[] = ['Hello', ', world'];
  error: Error | undefined;
  hang = false;
  listError: Error | undefined;
  readonly requests: LanguageModelRequest[] = [];
  private readonly changed = new Emitter<void>();
  readonly onDidChangeModels = this.changed.event;

  fireChanged(): void {
    this.changed.fire();
  }

  list(): Promise<readonly LanguageModelInfo[]> {
    if (this.listError) return Promise.reject(this.listError);
    return Promise.resolve([...this.models]);
  }

  send(request: LanguageModelRequest): AsyncIterable<string> {
    this.requests.push(request);
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    return {
      async *[Symbol.asyncIterator]() {
        for (const chunk of self.chunks) yield chunk;
        if (self.error) throw self.error;
        if (self.hang) await new Promise<never>(() => undefined);
      },
    };
  }
}

export type { CancellationToken };
