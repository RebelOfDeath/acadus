import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  COMMENTABLE,
  type CommentMessage,
  type CommentProblem,
  CommentServiceKey,
  type LocatedThread,
} from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';
import { openCommentLink } from './openLink';
import { authorLabel, commentMarkdown, OPEN_LINK_COMMAND, threadLabel } from './render';
import { shiftRange } from './shift';
import { linkTargets } from './targets';

/** The read-only pages that stand in for manuscript files that are gone. */
export const LOST_SCHEME = 'acadus-comments-lost';

const UPDATE_DELAY_MS = 400;

interface Shown {
  readonly workspace: AcadusWorkspace;
  readonly id: string;
  readonly thread: vscode.CommentThread;
  signature: string;
  /** Where the thread is, moved along with each edit until the files are read again. */
  range: vscode.Range | undefined;
}

export interface ThreadComment extends vscode.Comment {
  readonly messageId: string;
  readonly raw: string;
  readonly parent: vscode.CommentThread;
}

function normalized(text: string): string {
  return text.replaceAll('\r\n', '\n');
}

/** The offset of `position` in the text with LF line ends, which is what the comment service counts in. */
function offsetOf(document: vscode.TextDocument, position: vscode.Position): number {
  return normalized(document.getText(new vscode.Range(0, 0, position.line, position.character)))
    .length;
}

/**
 * The comment threads of the manuscripts, in the editor's own Comments API: the gutter, the thread at the
 * text and the Comments panel. The files under `.acadus/comments/` are the truth; this only draws them.
 */
export class CommentsController implements vscode.Disposable {
  private readonly controller: vscode.CommentController;
  private readonly shown = new Map<string, Shown>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly folders = new Map<string, vscode.Disposable>();
  private queue: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly lost = new Map<string, string>();
  private readonly reported = new Set<string>();

  constructor(private readonly shell: AcadusShell) {
    this.controller = vscode.comments.createCommentController('acadus.comments', 'Acadus');
    this.controller.options = {
      prompt: 'Comment on this text',
      placeHolder: 'Write a comment. @run:, @value:, @paper:, @commit: and @file: make links.',
    };
    this.controller.commentingRangeProvider = {
      provideCommentingRanges: (document) =>
        this.commentable(document.uri)
          ? [new vscode.Range(0, 0, Math.max(0, document.lineCount - 1), 0)]
          : [],
    };
    this.disposables.push(
      this.controller,
      vscode.workspace.registerTextDocumentContentProvider(LOST_SCHEME, {
        provideTextDocumentContent: (uri) => this.lost.get(uri.toString()) ?? '',
      }),
      vscode.commands.registerCommand(
        OPEN_LINK_COMMAND,
        async (root: unknown, kind: unknown, target: unknown, line: unknown) => {
          const workspace = this.shell.workspaces.list().find((w) => w.root === root);
          if (!workspace) return;
          try {
            await openCommentLink(linkTargets(this.shell, workspace), kind, target, line);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            await this.shell.platform.prompts.notify({ level: 'error', message });
          }
        },
      ),
      this.shell.workspaces.onDidChange(() => this.track()),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (!COMMENTABLE.test(event.document.uri.path)) return;
        this.follow(event);
        this.schedule();
      }),
    );
    this.track();
  }

  private commentable(uri: vscode.Uri): boolean {
    return COMMENTABLE.test(uri.path) && this.shell.workspaces.forUri(uri) !== undefined;
  }

  /** Watch the comments and manuscripts of the tracked folders. */
  private track(): void {
    const roots = new Set(this.shell.workspaces.list().map((w) => w.root));
    for (const [root, subscription] of this.folders) {
      if (roots.has(root)) continue;
      subscription.dispose();
      this.folders.delete(root);
    }
    for (const workspace of this.shell.workspaces.list()) {
      if (this.folders.has(workspace.root)) continue;
      const changed = () => this.schedule();
      const subscriptions: { dispose(): void }[] = [
        workspace.platform.events.on('commentsChanged', changed),
      ];
      // Comments and manuscripts also change from outside: an agent, a pull, a checkout.
      for (const pattern of ['.acadus/comments/**', '**/*.{tex,ltx,tikz}']) {
        const watcher = vscode.workspace.createFileSystemWatcher(
          new vscode.RelativePattern(vscode.Uri.file(workspace.root), pattern),
        );
        subscriptions.push(
          watcher,
          watcher.onDidCreate(changed),
          watcher.onDidChange(changed),
          watcher.onDidDelete(changed),
        );
      }
      this.folders.set(
        workspace.root,
        new vscode.Disposable(() => {
          for (const subscription of subscriptions) subscription.dispose();
        }),
      );
    }
    this.schedule();
  }

  /** Keep the threads at their text while it is typed in. */
  private follow(event: vscode.TextDocumentChangeEvent): void {
    const uri = event.document.uri.toString();
    for (const shown of this.shown.values()) {
      if (!shown.range || shown.thread.uri.toString() !== uri) continue;
      const moved = shiftRange(shown.range, event.contentChanges);
      if (sameRange(moved, shown.range)) continue;
      shown.range = moved;
      shown.thread.range = moved;
    }
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), UPDATE_DELAY_MS);
  }

  /** Read the threads of every folder and bring the editor's threads in step. One run at a time. */
  refresh(): Promise<void> {
    const run = this.queue.then(() => this.draw());
    this.queue = run.catch((error: unknown) => {
      this.shell.log.warn(`Reading the comment threads failed: ${String(error)}`);
    });
    return this.queue as Promise<void>;
  }

  private async draw(): Promise<void> {
    const seen = new Set<string>();
    for (const workspace of this.shell.workspaces.list()) {
      const service = workspace.get(CommentServiceKey);
      const { threads, problems } = await service.list();
      this.report(problems);
      if (threads.length === 0) continue;
      const me = (await service.author()).name;
      for (const thread of threads) {
        const key = `${workspace.root}\0${thread.id}`;
        seen.add(key);
        await this.show(key, workspace, thread, me);
      }
    }
    for (const [key, shown] of this.shown) {
      if (seen.has(key)) continue;
      shown.thread.dispose();
      this.shown.delete(key);
    }
  }

  /** A file that cannot be read stays as it is; the log says so once. */
  private report(problems: readonly CommentProblem[]): void {
    for (const problem of problems) {
      const line = `Comment file ${problem.file} ${problem.reason}.`;
      if (this.reported.has(line)) continue;
      this.reported.add(line);
      this.shell.log.warn(line);
    }
  }

  private async uriFor(workspace: AcadusWorkspace, thread: LocatedThread): Promise<vscode.Uri> {
    const file = workspace.resolve(thread.anchor.file);
    const stat = await workspace.platform.fs.stat(file).catch(() => undefined);
    if (stat?.type === 'file') return vscode.Uri.file(file);
    const uri = vscode.Uri.from({
      scheme: LOST_SCHEME,
      path: `/${thread.anchor.file}`,
      query: thread.id,
    });
    this.lost.set(
      uri.toString(),
      `The file ${thread.anchor.file} is gone. The comment was on:\n\n${thread.anchor.quote}\n`,
    );
    return uri;
  }

  private async show(
    key: string,
    workspace: AcadusWorkspace,
    located: LocatedThread,
    me: string,
  ): Promise<void> {
    const uri = await this.uriFor(workspace, located);
    const place = located.place;
    const range = place
      ? new vscode.Range(place.line - 1, place.column, place.endLine - 1, place.endColumn)
      : undefined;
    let shown = this.shown.get(key);
    if (shown && shown.thread.uri.toString() !== uri.toString()) {
      shown.thread.dispose();
      shown = undefined;
    }
    if (!shown) {
      const thread = this.controller.createCommentThread(
        uri,
        range ?? new vscode.Range(0, 0, 0, 0),
        [],
      );
      thread.collapsibleState = vscode.CommentThreadCollapsibleState.Collapsed;
      shown = { workspace, id: located.id, thread, signature: '', range };
      this.shown.set(key, shown);
    }
    const thread = shown.thread;
    // A thread whose text is gone belongs to the file as a whole: no line is the right one.
    if (!sameRange(thread.range, range)) thread.range = range;
    shown.range = range;
    const signature = JSON.stringify([located.messages, located.status, threadLabel(located), me]);
    if (signature === shown.signature) return;
    shown.signature = signature;
    const editing = new Map(
      (thread.comments as ThreadComment[])
        .filter((c) => c.mode === vscode.CommentMode.Editing)
        .map((c) => [c.messageId, c]),
    );
    thread.label = threadLabel(located);
    thread.contextValue = located.status;
    thread.state =
      located.status === 'resolved'
        ? vscode.CommentThreadState.Resolved
        : vscode.CommentThreadState.Unresolved;
    thread.comments = located.messages.map(
      (message) => editing.get(message.id) ?? this.comment(workspace, thread, message, me),
    );
  }

  private comment(
    workspace: AcadusWorkspace,
    parent: vscode.CommentThread,
    message: CommentMessage,
    me: string,
  ): ThreadComment {
    let body: vscode.MarkdownString;
    if (message.deleted) body = new vscode.MarkdownString('_Message deleted._');
    else {
      body = new vscode.MarkdownString(commentMarkdown(message.text, workspace.root));
      body.isTrusted = { enabledCommands: [OPEN_LINK_COMMAND] };
    }
    const own = !message.deleted && !message.author.agent && message.author.name === me;
    const label = message.conflict
      ? 'edited on two branches'
      : message.edited && !message.deleted
        ? 'edited'
        : undefined;
    return {
      messageId: message.id,
      raw: message.text,
      parent,
      body,
      mode: vscode.CommentMode.Preview,
      author: { name: authorLabel(message.author) },
      contextValue: own ? 'own' : 'other',
      timestamp: new Date(message.at),
      ...(label ? { label } : {}),
    };
  }

  private shownFor(thread: vscode.CommentThread): Shown | undefined {
    return [...this.shown.values()].find((s) => s.thread === thread);
  }

  /** Comment on Selection: open the editor's own comment box at the selection. */
  async add(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !this.commentable(editor.document.uri)) {
      await this.shell.platform.prompts.notify({
        level: 'info',
        message: 'Open a .tex file of an Acadus project and select the text to comment on.',
      });
      return;
    }
    await vscode.commands.executeCommand('workbench.action.addComment');
  }

  /** The Comment and Reply buttons of the comment box: a reply to a thread, or the first comment of a new one. */
  async reply(argument: unknown): Promise<void> {
    const reply = argument as vscode.CommentReply | undefined;
    if (!reply?.thread || reply.text.trim() === '') return;
    const known = this.shownFor(reply.thread);
    if (known) {
      await known.workspace.get(CommentServiceKey).reply(known.id, reply.text);
      await this.refresh();
      return;
    }
    const uri = reply.thread.uri;
    const workspace = this.shell.workspaces.forUri(uri);
    const file = workspace?.relativeOf(uri.fsPath);
    if (!workspace || file === undefined) return;
    const document = await vscode.workspace.openTextDocument(uri);
    let range: vscode.Range = reply.thread.range ?? new vscode.Range(0, 0, 0, 0);
    // A comment from the gutter has no selection: it is on the whole line.
    if (range.isEmpty) range = document.lineAt(range.start.line).range;
    const started = await workspace.get(CommentServiceKey).start({
      file,
      start: offsetOf(document, range.start),
      end: offsetOf(document, range.end),
      text: reply.text,
    });
    reply.thread.dispose();
    await this.refresh();
    const shown = this.shown.get(`${workspace.root}\0${started.id}`);
    if (shown) shown.thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
  }

  /** Resolve or reopen. From the comment box, what was written there is sent as a reply first. */
  async setResolved(argument: unknown, resolved: boolean): Promise<void> {
    const reply = argument as Partial<vscode.CommentReply> | undefined;
    const thread = reply?.thread ?? (argument as vscode.CommentThread);
    const known = this.shownFor(thread);
    if (!known) return;
    const service = known.workspace.get(CommentServiceKey);
    if (reply?.text?.trim()) await service.reply(known.id, reply.text);
    if (resolved) await service.resolve(known.id);
    else await service.reopen(known.id);
    await this.refresh();
  }

  private replace(comment: ThreadComment, changes: Partial<vscode.Comment>): void {
    comment.parent.comments = (comment.parent.comments as ThreadComment[]).map((c) =>
      c.messageId === comment.messageId ? { ...c, ...changes } : c,
    );
  }

  private current(argument: unknown): ThreadComment | undefined {
    const comment = argument as ThreadComment | undefined;
    return (comment?.parent?.comments as ThreadComment[] | undefined)?.find(
      (c) => c.messageId === comment?.messageId,
    );
  }

  edit(argument: unknown): Promise<void> {
    const comment = this.current(argument);
    if (comment) this.replace(comment, { body: comment.raw, mode: vscode.CommentMode.Editing });
    return Promise.resolve();
  }

  async save(argument: unknown): Promise<void> {
    // The argument carries the text as typed; the thread still has the object from before the editing.
    const typed = argument as ThreadComment | undefined;
    const comment = this.current(argument);
    const known = comment && this.shownFor(comment.parent);
    if (!typed || !comment || !known) return;
    const text = typeof typed.body === 'string' ? typed.body : typed.body.value;
    if (text !== comment.raw) {
      await known.workspace.get(CommentServiceKey).edit(known.id, comment.messageId, text);
    }
    await this.restore(known, comment);
  }

  async cancel(argument: unknown): Promise<void> {
    const comment = this.current(argument);
    const known = comment && this.shownFor(comment.parent);
    if (comment && known) await this.restore(known, comment);
  }

  /** Leave the editing mode: draw the thread again from the files. */
  private async restore(known: Shown, comment: ThreadComment): Promise<void> {
    this.replace(comment, { mode: vscode.CommentMode.Preview });
    known.signature = '';
    await this.refresh();
  }

  async remove(argument: unknown): Promise<void> {
    const comment = this.current(argument);
    const known = comment && this.shownFor(comment.parent);
    if (!comment || !known) return;
    const sure = await this.shell.platform.prompts.confirm({
      title: 'Delete Comment',
      message: 'Delete this comment?',
      detail: 'It disappears from the thread. Its text stays in the Git history of the project.',
      level: 'danger',
      confirmLabel: 'Delete',
    });
    if (!sure) return;
    await known.workspace.get(CommentServiceKey).remove(known.id, comment.messageId);
    await this.refresh();
  }

  /** Every thread of the open projects in a list, also those whose text is gone. */
  async showAll(): Promise<void> {
    await this.refresh();
    const items = [];
    let unread = 0;
    for (const workspace of this.shell.workspaces.list()) {
      const { threads, problems } = await workspace.get(CommentServiceKey).list();
      this.report(problems);
      unread += problems.length;
      for (const thread of threads) {
        const first = thread.messages.find((m) => !m.deleted);
        const state =
          thread.place === null
            ? 'text removed'
            : `line ${thread.place.line}${thread.place.current === null ? '' : ', text changed'}`;
        items.push({
          value: `${workspace.root}\0${thread.id}`,
          label: first?.text.split('\n')[0] ?? '',
          description: `${thread.anchor.file}, ${state}${thread.status === 'resolved' ? ', resolved' : ''}`,
          detail: thread.anchor.quote,
        });
      }
    }
    if (unread > 0) {
      // Not awaited: the list opens at once.
      void this.shell.platform.prompts.notify({
        level: 'warning',
        message: `${unread} comment ${unread === 1 ? 'file' : 'files'} could not be read. The Acadus log names them.`,
      });
    }
    if (items.length === 0) {
      await this.shell.platform.prompts.notify({
        level: 'info',
        message: 'There are no comment threads. Select text in a .tex file to start one.',
      });
      return;
    }
    const key = await this.shell.platform.prompts.pick(items, { title: 'Comment Threads' });
    const shown = key === undefined ? undefined : this.shown.get(key);
    if (!shown) return;
    const document = await vscode.workspace.openTextDocument(shown.thread.uri);
    const editor = await vscode.window.showTextDocument(document, { preview: false });
    shown.thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
    editor.revealRange(shown.thread.range ?? new vscode.Range(0, 0, 0, 0));
  }

  dispose(): void {
    clearTimeout(this.timer);
    for (const subscription of this.folders.values()) subscription.dispose();
    this.folders.clear();
    for (const shown of this.shown.values()) shown.thread.dispose();
    this.shown.clear();
    for (const disposable of this.disposables.reverse()) disposable.dispose();
  }
}

function sameRange(a: vscode.Range | undefined, b: vscode.Range | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    a.start.line === b.start.line &&
    a.start.character === b.start.character &&
    a.end.line === b.end.line &&
    a.end.character === b.end.character
  );
}
