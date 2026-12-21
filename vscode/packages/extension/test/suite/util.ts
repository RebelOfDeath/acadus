import * as vscode from 'vscode';
import { CancellationTokenSource } from '@acadus/core';
import type { AcadusEventMap, AcadusEventName, CancellationToken, EventBus } from '@acadus/core';
import type {
  DiffText,
  InputRequest,
  MessageRequest,
  ProgressReport,
  ProgressRequest,
  QuickPickRequest,
  WindowPort,
} from '../../src/platform/WindowPort';
import type { AcadusApi } from '../../src/extension';

export const EXTENSION_ID = 'acadus.acadus';

export function getExtension(): vscode.Extension<AcadusApi> {
  const extension = vscode.extensions.getExtension<AcadusApi>(EXTENSION_ID);
  if (!extension) throw new Error(`Extension ${EXTENSION_ID} is not installed in the test host`);
  return extension;
}

export async function waitFor(
  condition: () => boolean,
  timeoutMs: number,
  intervalMs = 25,
): Promise<number> {
  const started = performance.now();
  while (!condition()) {
    if (performance.now() - started > timeoutMs) {
      throw new Error(`Timed out after ${timeoutMs} ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return Math.round(performance.now() - started);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Resolves with the payload of the next `name` event on the bus, or rejects after `timeoutMs`. */
export function waitForEvent<K extends AcadusEventName>(
  events: EventBus,
  name: K,
  timeoutMs: number,
): Promise<AcadusEventMap[K]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      subscription.dispose();
      reject(new Error(`No ${name} event within ${timeoutMs} ms`));
    }, timeoutMs);
    const subscription = events.on(name, (payload) => {
      clearTimeout(timer);
      subscription.dispose();
      resolve(payload);
    });
  });
}

/** Records every `name` event until disposed. */
export function collect<K extends AcadusEventName>(
  events: EventBus,
  name: K,
): { items: AcadusEventMap[K][]; clear(): void; dispose(): void } {
  const items: AcadusEventMap[K][] = [];
  const subscription = events.on(name, (payload) => items.push(payload));
  return {
    items,
    clear: () => items.splice(0),
    dispose: () => subscription.dispose(),
  };
}

/**
 * A window port for the integration tests: nobody can click a modal in a test window, so messages are
 * recorded and answered by a script. `answer` picks the button of a message (default: none clicked, which
 * resolves the way a dismissed message does); quick picks choose the first entry; diffs are recorded.
 */
export class RecordingWindow implements WindowPort {
  readonly messages: MessageRequest[] = [];
  readonly diffs: { title: string; original: string; proposed: string }[] = [];
  readonly progress: ProgressRequest[] = [];
  readonly inputs: InputRequest[] = [];
  answer: (request: MessageRequest) => string | undefined = () => undefined;
  inputAnswer: (request: InputRequest) => string | undefined = () => undefined;
  /** The index of the entry a quick pick chooses (default: the first). */
  pickAnswer: (request: QuickPickRequest) => number = () => 0;
  readonly picks: QuickPickRequest[] = [];

  showMessage(request: MessageRequest): Promise<string | undefined> {
    this.messages.push(request);
    return Promise.resolve(this.answer(request));
  }
  showQuickPick(request: QuickPickRequest): Promise<readonly number[] | undefined> {
    this.picks.push(request);
    const chosen = request.entries[this.pickAnswer(request)];
    return Promise.resolve(chosen ? [chosen.index] : undefined);
  }
  showInput(request: InputRequest): Promise<string | undefined> {
    this.inputs.push(request);
    return Promise.resolve(this.inputAnswer(request));
  }
  withProgress<T>(
    request: ProgressRequest,
    work: (report: (value: ProgressReport) => void, token: CancellationToken) => Promise<T>,
  ): Promise<T> {
    this.progress.push(request);
    const source = new CancellationTokenSource();
    return work(() => undefined, source.token);
  }
  showDiff(title: string, original: DiffText, proposed: DiffText): Promise<void> {
    this.diffs.push({ title, original: original.text, proposed: proposed.text });
    return Promise.resolve();
  }
  log(): void {}

  /** The text of every message shown, headline first and detail after it. */
  texts(): string[] {
    return this.messages.map((m) => [m.message, m.detail].filter(Boolean).join('\n'));
  }
}

/**
 * Accept every change of every review, as a person clicking Accept All and Apply would. Proposed rewrites
 * open in the review editor, which nobody can click in a test window.
 */
export function acceptEveryReview(extension: vscode.Extension<AcadusApi>): void {
  extension.exports.shell.platform.prompts.setReviewer((request) =>
    Promise.resolve({
      files: request.files.map((file) => ({
        path: file.path,
        content: file.incoming,
        hunks: [],
        accepted: true,
      })),
    }),
  );
}
