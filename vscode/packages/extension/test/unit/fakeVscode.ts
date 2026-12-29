/**
 * The part of the `vscode` module that the visual editors use, with real text documents. For
 * `vi.mock('vscode', () => fakeVscode.module)`: undo, visible editors and dialogs are what a test sets.
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

type Listener<T> = (event: T) => unknown;

class Emitter<T> {
  private readonly listeners = new Set<Listener<T>>();
  readonly event = (listener: Listener<T>) => {
    this.listeners.add(listener);
    return { dispose: () => void this.listeners.delete(listener) };
  };
  fire(event: T): void {
    for (const listener of [...this.listeners]) listener(event);
  }
}

class Position {
  constructor(
    readonly line: number,
    readonly character: number,
  ) {}
}
class Range {
  constructor(
    readonly start: Position,
    readonly end: Position,
  ) {}
}
class Selection extends Range {}

export class FakeUri {
  readonly fsPath: string;
  constructor(
    readonly scheme: string,
    readonly path: string,
  ) {
    this.fsPath = path;
  }
  static file = (file: string) => new FakeUri('file', file);
  static joinPath = (base: FakeUri, ...parts: string[]) =>
    new FakeUri(base.scheme, path.posix.join(base.path, ...parts));
  with(change: { path: string }): FakeUri {
    return new FakeUri(this.scheme, change.path);
  }
  toString(): string {
    return `${this.scheme}://${this.path}`;
  }
}

export interface Change {
  rangeOffset: number;
  rangeLength: number;
  text: string;
}

const changed = new Emitter<{ document: FakeDocument; contentChanges: Change[] }>();

export class FakeDocument {
  isDirty = false;
  isClosed = false;
  /** Every text it had before, one for each step. */
  readonly history: string[] = [];
  constructor(
    readonly uri: FakeUri,
    private text: string,
  ) {}
  getText(range?: Range): string {
    return range
      ? this.text.slice(this.offsetAt(range.start), this.offsetAt(range.end))
      : this.text;
  }
  offsetAt({ line, character }: Position): number {
    const lines = this.text.split('\n');
    return lines.slice(0, line).reduce((sum, l) => sum + l.length + 1, 0) + character;
  }
  validatePosition = (position: Position) => position;
  /** The editor's text becomes `text`, as after typing or a reload. */
  set(text: string, dirty = true): void {
    this.history.push(this.text);
    const contentChanges = [{ rangeOffset: 0, rangeLength: this.text.length, text }];
    this.text = text;
    this.isDirty = dirty;
    changed.fire({ document: this, contentChanges });
  }
}

const documents = new Map<string, FakeDocument>();
const events = {
  changed,
  selection: new Emitter<unknown>(),
  renamed: new Emitter<{ files: { oldUri: FakeUri; newUri: FakeUri }[] }>(),
  trusted: new Emitter<void>(),
  willSave: new Emitter<unknown>(),
  file: new Emitter<FakeUri>(),
};

class WorkspaceEdit {
  readonly edits: { uri: FakeUri; range: Range; text: string }[] = [];
  replace(uri: FakeUri, range: Range, text: string): void {
    this.edits.push({ uri, range, text });
  }
}

const nothing = () => ({ dispose: () => {} });

const module = {
  Position,
  Range,
  Selection,
  Uri: FakeUri,
  WorkspaceEdit,
  RelativePattern: class {},
  ViewColumn: { Beside: -2, One: 1, Two: 2 },
  TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
  env: { language: 'en', remoteName: undefined as string | undefined },
  window: {
    visibleTextEditors: [] as unknown[],
    activeTextEditor: undefined as unknown,
    onDidChangeTextEditorSelection: events.selection.event,
    showTextDocument: (document: FakeDocument) => {
      const editor = { document, viewColumn: 1, revealRange: () => {} };
      fakeVscode.shown.push(editor);
      return Promise.resolve(editor);
    },
    showOpenDialog: () => Promise.resolve(undefined),
  },
  workspace: {
    isTrusted: true,
    workspaceFolders: [] as { uri: FakeUri }[],
    fs: {
      isWritableFileSystem: () => true,
      readFile: (uri: FakeUri) => readFile(uri.fsPath),
      stat: async (uri: FakeUri) => ({ size: (await stat(uri.fsPath)).size }),
      writeFile: async (uri: FakeUri, data: Uint8Array) => {
        await mkdir(path.dirname(uri.fsPath), { recursive: true });
        await writeFile(uri.fsPath, data);
      },
    },
    decode: (data: Uint8Array) => Promise.resolve(Buffer.from(data).toString('utf8')),
    openTextDocument: async (uri: FakeUri) => {
      const open = documents.get(uri.toString());
      if (open && !open.isClosed) return open;
      const document = new FakeDocument(uri, await readFile(uri.fsPath, 'utf8'));
      documents.set(uri.toString(), document);
      return document;
    },
    applyEdit: (edit: WorkspaceEdit) => {
      const uri = edit.edits[0]!.uri;
      const document = documents.get(uri.toString())!;
      const crlf = document.getText().includes('\r\n');
      const text = edit.edits
        .map((e) => ({
          from: document.offsetAt(e.range.start),
          to: document.offsetAt(e.range.end),
          text: crlf ? e.text.replaceAll('\n', '\r\n') : e.text,
        }))
        .sort((a, b) => b.from - a.from)
        .reduce((t, e) => t.slice(0, e.from) + e.text + t.slice(e.to), document.getText());
      document.set(text);
      return Promise.resolve(true);
    },
    onDidChangeTextDocument: events.changed.event,
    onDidRenameFiles: events.renamed.event,
    onDidGrantWorkspaceTrust: events.trusted.event,
    onWillSaveTextDocument: events.willSave.event,
    createFileSystemWatcher: () => ({
      onDidChange: events.file.event,
      onDidCreate: nothing,
      onDidDelete: nothing,
      dispose: () => {},
    }),
  },
  commands: {
    executeCommand: (id: string, ...args: unknown[]) => {
      fakeVscode.commands.push([id, ...args]);
      return Promise.resolve(undefined);
    },
  },
};

export const fakeVscode = {
  module,
  events,
  /** Commands that were run, with their arguments. */
  commands: [] as unknown[][],
  /** Editors that were opened. */
  shown: [] as { document: FakeDocument }[],
  reset(): void {
    documents.clear();
    this.commands.length = 0;
    this.shown.length = 0;
    module.window.visibleTextEditors = [];
    module.window.activeTextEditor = undefined;
    module.workspace.isTrusted = true;
    module.workspace.workspaceFolders = [];
  },
};
