import { describe, expect, it, vi } from 'vitest';
import { CommentServiceKey, registerGroundingServices } from '@acadus/core';
import { createTestWorkspace, RecordingLogger } from '@acadus/core/testing';
import type { AcadusShell } from '../../../src/shell/AcadusShell';

/** The part of the `vscode` module the controller uses. */
const fake = vi.hoisted(() => {
  class Position {
    constructor(
      readonly line: number,
      readonly character: number,
    ) {}
  }
  class Range {
    readonly start: Position;
    readonly end: Position;
    constructor(a: number, b: number, c: number, d: number) {
      this.start = new Position(a, b);
      this.end = new Position(c, d);
    }
    get isEmpty() {
      return this.start.line === this.end.line && this.start.character === this.end.character;
    }
  }
  class Disposable {
    constructor(private readonly run: () => void = () => {}) {}
    dispose() {
      this.run();
    }
  }
  interface Thread {
    uri: { fsPath: string; toString(): string };
    range: Range | undefined;
    comments: unknown[];
    label?: string;
    contextValue?: string;
    state?: number;
    collapsibleState?: number;
    dispose(): void;
  }
  const threads = new Set<Thread>();
  const typed: { listener?: (event: unknown) => void } = {};
  const uri = (fsPath: string) => ({ fsPath, path: fsPath, toString: () => `file://${fsPath}` });
  const module = {
    Position,
    Range,
    Disposable,
    MarkdownString: class {
      isTrusted?: unknown;
      constructor(readonly value: string) {}
    },
    RelativePattern: class {},
    Uri: {
      file: uri,
      from: (parts: { scheme: string; path: string }) => ({
        ...uri(parts.path),
        toString: () => `${parts.scheme}:${parts.path}`,
      }),
    },
    CommentMode: { Editing: 0, Preview: 1 },
    CommentThreadState: { Unresolved: 0, Resolved: 1 },
    CommentThreadCollapsibleState: { Collapsed: 0, Expanded: 1 },
    comments: {
      createCommentController: () => ({
        createCommentThread: (target: Thread['uri'], range: Range, comments: unknown[]) => {
          const thread: Thread = {
            uri: target,
            range,
            comments,
            dispose: () => threads.delete(thread),
          };
          threads.add(thread);
          return thread;
        },
        dispose: () => {},
      }),
    },
    commands: { registerCommand: () => new Disposable() },
    workspace: {
      openTextDocument: () => {
        const lines = ['We train the model.', 'Our model beats the baseline.', ''];
        const offset = (p: Position) =>
          lines.slice(0, p.line).join('\r\n').length + (p.line > 0 ? 2 : 0) + p.character;
        return Promise.resolve({
          getText: (r: Range) => lines.join('\r\n').slice(offset(r.start), offset(r.end)),
          lineAt: (line: number) => ({ range: new Range(line, 0, line, lines[line]!.length) }),
        });
      },
      registerTextDocumentContentProvider: () => new Disposable(),
      onDidChangeTextDocument: (listener: (event: unknown) => void) => {
        typed.listener = listener;
        return new Disposable();
      },
      createFileSystemWatcher: () => ({
        onDidCreate: () => new Disposable(),
        onDidChange: () => new Disposable(),
        onDidDelete: () => new Disposable(),
        dispose: () => {},
      }),
    },
  };
  return { module, threads, typed };
});

vi.mock('vscode', () => fake.module);

const { CommentsController } = await import('../../../src/comments/controller');

const TEX = 'We train the model.\nOur model beats the baseline.\n';

async function setup() {
  const { workspace, platform } = createTestWorkspace({
    root: '/p',
    registrations: [registerGroundingServices],
  });
  platform.fs.setFile('/p/.acadus/manifest.yaml', 'version: 1\nproducers: []\n');
  platform.fs.setFile('/p/paper/main.tex', TEX);
  const shell = {
    platform,
    log: new RecordingLogger(),
    workspaces: {
      list: () => [workspace],
      forUri: () => workspace,
      onDidChange: () => new fake.module.Disposable(),
    },
  } as unknown as AcadusShell;
  fake.threads.clear();
  const controller = new CommentsController(shell);
  const comments = workspace.get(CommentServiceKey);
  const at = TEX.indexOf('beats');
  const started = await comments.start({
    file: 'paper/main.tex',
    start: at,
    end: at + 'beats'.length,
    text: 'By how much? @run:r1',
  });
  await controller.refresh();
  return { controller, comments, platform, started, thread: () => [...fake.threads][0]! };
}

interface Drawn {
  body: { value: string };
  contextValue: string;
  mode: number;
  parent: unknown;
  messageId: string;
}

describe('the comment threads in the editor', () => {
  it('are drawn at their text and follow a resolve', async () => {
    const t = await setup();
    expect(t.thread().range).toMatchObject({
      start: { line: 1, character: 10 },
      end: { line: 1, character: 15 },
    });
    expect(t.thread().contextValue).toBe('open');
    const drawn = t.thread().comments as Drawn[];
    expect(drawn[0]!.body.value).toContain('command:acadus.comments.openLink?');
    expect(drawn[0]!.contextValue).toBe('own');

    await t.controller.setResolved({ thread: t.thread(), text: 'Done.' }, true);
    expect(t.thread().contextValue).toBe('resolved');
    expect(t.thread().comments).toHaveLength(2);
    expect(fake.threads.size).toBe(1);
  });

  it('start from the gutter on the whole line, also in a file with CRLF line ends', async () => {
    const t = await setup();
    let disposed = false;
    const fresh = {
      uri: fake.module.Uri.file('/p/paper/main.tex'),
      range: new fake.module.Range(1, 0, 1, 0),
      comments: [],
      dispose: () => {
        disposed = true;
      },
    };
    await t.controller.reply({ thread: fresh, text: 'Which baseline?' });
    const quotes = (await t.comments.list()).threads.map((thread) => thread.anchor.quote);
    expect(quotes).toContain('Our model beats the baseline.');
    expect(disposed).toBe(true);
    expect(fake.threads.size).toBe(2);
  });

  it('keep a thread whose text is gone on the file, without a line', async () => {
    const t = await setup();
    t.platform.fs.setFile('/p/paper/main.tex', 'Something else entirely.\n');
    await t.controller.refresh();
    expect(t.thread().range).toBeUndefined();
    expect(t.thread().label).toBe('Text removed: “beats”');
  });

  it('move with the text while it is typed, and say when the text was edited', async () => {
    const t = await setup();
    fake.typed.listener!({
      document: { uri: t.thread().uri },
      contentChanges: [{ range: new fake.module.Range(1, 0, 1, 0), text: 'So. ' }],
    });
    expect(t.thread().range).toMatchObject({
      start: { line: 1, character: 14 },
      end: { line: 1, character: 19 },
    });

    t.platform.fs.setFile('/p/paper/main.tex', TEX.replace('beats', 'matches'));
    await t.controller.refresh();
    expect(t.thread().label).toBe('Text changed. The comment was on “beats”');
    expect(t.thread().range).toMatchObject({
      start: { line: 1, character: 10 },
      end: { line: 1, character: 17 },
    });
  });

  it('keep what is being typed while a reply arrives, then save the edit', async () => {
    const t = await setup();
    const first = (t.thread().comments as Drawn[])[0]!;
    await t.controller.edit(first);
    expect((t.thread().comments as Drawn[])[0]!.mode).toBe(0);
    await t.comments.reply(t.started.id, 'About 3%.', { agent: true });
    await t.controller.refresh();
    const editing = (t.thread().comments as Drawn[])[0]!;
    expect(editing.mode).toBe(0);

    await t.controller.save({ ...editing, body: 'By how many points?' });
    const saved = t.thread().comments as Drawn[];
    expect(saved[0]!.mode).toBe(1);
    expect((await t.comments.thread(t.started.id)).messages[0]!.text).toBe('By how many points?');
    expect(saved[1]!.contextValue).toBe('other');
  });
});
