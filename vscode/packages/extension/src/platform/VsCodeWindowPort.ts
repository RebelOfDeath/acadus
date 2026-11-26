import * as vscode from 'vscode';
import type { CancellationToken } from '@acadus/core';
import type {
  DiffText,
  InputRequest,
  MessageRequest,
  ProgressReport,
  ProgressRequest,
  QuickPickRequest,
  WindowPort,
} from './WindowPort';

/** Scheme of the virtual documents that back the diff editors. */
export const DIFF_SCHEME = 'acadus-diff';

/** Serves the texts of the diff editors that prompts open. Register once per window. */
export class DiffContentProvider implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly texts = new Map<string, string>();
  private counter = 0;
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changed.event;

  add(text: string, fileName: string): vscode.Uri {
    this.counter += 1;
    const safeName = fileName.split(/[\\/]/).pop() || 'text.txt';
    const uri = vscode.Uri.from({ scheme: DIFF_SCHEME, path: `/${this.counter}/${safeName}` });
    this.texts.set(uri.toString(), text);
    // Keep the newest few hundred; a diff editor that stays open for days still resolves its text.
    if (this.texts.size > 400) {
      for (const key of [...this.texts.keys()].slice(0, 100)) this.texts.delete(key);
    }
    return uri;
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.texts.get(uri.toString()) ?? '';
  }

  dispose(): void {
    this.texts.clear();
    this.changed.dispose();
  }
}

/** {@link WindowPort} over `vscode.window`. Holds no logic beyond the mapping of requests to calls. */
export class VsCodeWindowPort implements WindowPort {
  constructor(
    private readonly diffs: DiffContentProvider,
    private readonly output: vscode.LogOutputChannel,
  ) {}

  async showMessage(request: MessageRequest): Promise<string | undefined> {
    const items: vscode.MessageItem[] = request.buttons.map((button) => ({
      title: button.title,
      isCloseAffordance: button.closes === true,
    }));
    const options: vscode.MessageOptions = request.modal
      ? { modal: true, ...(request.detail ? { detail: request.detail } : {}) }
      : {};
    const show =
      request.severity === 'error'
        ? vscode.window.showErrorMessage
        : request.severity === 'warning'
          ? vscode.window.showWarningMessage
          : vscode.window.showInformationMessage;
    const chosen = await show(request.message, options, ...items);
    return chosen?.title;
  }

  async showQuickPick(request: QuickPickRequest): Promise<readonly number[] | undefined> {
    type Entry = vscode.QuickPickItem & { index: number };
    const items: Entry[] = request.entries.map((entry) => ({
      label: entry.label,
      ...(entry.description !== undefined ? { description: entry.description } : {}),
      ...(entry.detail !== undefined ? { detail: entry.detail } : {}),
      ...(entry.picked ? { picked: true } : {}),
      index: entry.index,
    }));
    const options = {
      title: request.title,
      ...(request.placeholder ? { placeHolder: request.placeholder } : {}),
      matchOnDescription: true,
      matchOnDetail: true,
    };
    if (request.canPickMany) {
      const chosen = await vscode.window.showQuickPick(items, { ...options, canPickMany: true });
      return chosen?.map((item) => item.index);
    }
    const chosen = await vscode.window.showQuickPick(items, options);
    return chosen ? [chosen.index] : undefined;
  }

  showInput(request: InputRequest): Promise<string | undefined> {
    const { validate } = request;
    return Promise.resolve(
      vscode.window.showInputBox({
        title: request.title,
        ...(request.prompt !== undefined ? { prompt: request.prompt } : {}),
        ...(request.placeholder !== undefined ? { placeHolder: request.placeholder } : {}),
        ...(request.value !== undefined ? { value: request.value } : {}),
        password: request.password,
        ignoreFocusOut: true,
        ...(validate ? { validateInput: (text: string) => validate(text) } : {}),
      }),
    );
  }

  withProgress<T>(
    request: ProgressRequest,
    work: (report: (value: ProgressReport) => void, token: CancellationToken) => Promise<T>,
  ): Promise<T> {
    return Promise.resolve(
      vscode.window.withProgress(
        {
          location:
            request.location === 'window'
              ? vscode.ProgressLocation.Window
              : vscode.ProgressLocation.Notification,
          title: request.title,
          cancellable: request.cancellable,
        },
        (progress, token) => work((value) => progress.report(value), token),
      ),
    );
  }

  async showDiff(title: string, original: DiffText, proposed: DiffText): Promise<void> {
    const fileName = original.fileName ?? proposed.fileName ?? 'text.txt';
    const left = this.diffs.add(original.text, fileName);
    const right = this.diffs.add(proposed.text, fileName);
    await vscode.commands.executeCommand('vscode.diff', left, right, title, {
      preview: true,
      preserveFocus: true,
    });
  }

  log(level: 'info' | 'warn' | 'error', message: string): void {
    this.output[level](message);
  }
}
