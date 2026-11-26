import type { CancellationToken, Disposable } from '@acadus/core';
import type {
  DiffText,
  InputRequest,
  MessageRequest,
  ProgressReport,
  ProgressRequest,
  QuickPickRequest,
  WindowPort,
} from './WindowPort';

/**
 * A {@link WindowPort} that forwards to another one, which tests can replace. The integration tests run
 * in a real window where nobody can click a modal, so they substitute a port that records every message and
 * answers as the test scripts. In the shipped extension nothing substitutes it.
 */
export class SwitchableWindowPort implements WindowPort {
  private override: WindowPort | undefined;

  constructor(private readonly real: WindowPort) {}

  /** Route all calls to `port` until the returned handle is disposed. */
  substitute(port: WindowPort): Disposable {
    this.override = port;
    return {
      dispose: () => {
        if (this.override === port) this.override = undefined;
      },
    };
  }

  private get target(): WindowPort {
    return this.override ?? this.real;
  }

  showMessage(request: MessageRequest): Promise<string | undefined> {
    return this.target.showMessage(request);
  }
  showQuickPick(request: QuickPickRequest): Promise<readonly number[] | undefined> {
    return this.target.showQuickPick(request);
  }
  showInput(request: InputRequest): Promise<string | undefined> {
    return this.target.showInput(request);
  }
  withProgress<T>(
    request: ProgressRequest,
    work: (report: (value: ProgressReport) => void, token: CancellationToken) => Promise<T>,
  ): Promise<T> {
    return this.target.withProgress(request, work);
  }
  showDiff(title: string, original: DiffText, proposed: DiffText): Promise<void> {
    return this.target.showDiff(title, original, proposed);
  }
  log(level: 'info' | 'warn' | 'error', message: string): void {
    this.target.log(level, message);
  }
}
