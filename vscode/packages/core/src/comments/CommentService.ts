import { randomBytes } from 'node:crypto';
import os from 'node:os';
import { ToolError } from '../contracts/errors';
import { processSucceeded } from '../contracts/process';
import { type AcadusWorkspace, serviceKey } from '../contracts/workspace';
import { locate, type Lost, makeAnchor, passages } from './anchor';
import { type CommentProblem, CommentStore } from './CommentStore';
import {
  type CommentAnchor,
  type CommentAuthor,
  type CommentEvent,
  eventId,
  type CommentEventKind,
  isSafeRelativePath,
  MAX_EVENTS_PER_THREAD,
  MAX_NAME,
  MAX_TEXT,
  MAX_THREADS,
} from './format';
import { type CommentThread, heads, reduceThread } from './reducer';

/** Where a thread's text is now. Lines are 1-based. */
export interface ThreadPlace {
  readonly start: number;
  readonly end: number;
  readonly line: number;
  readonly endLine: number;
  /** 0-based, for editors that place text by line and column. */
  readonly column: number;
  readonly endColumn: number;
  /** What stands there now when the commented text was changed, else `null`. */
  readonly current: string | null;
}

export interface LocatedThread extends CommentThread {
  /** `null` when the text was removed. */
  readonly place: ThreadPlace | null;
  /** Why there is no place: `no file` when the file itself is gone. */
  readonly lost: Lost | 'no file' | null;
}

export interface CommentList {
  /** Open and resolved threads that have a message left, by file and place. */
  readonly threads: readonly LocatedThread[];
  readonly problems: readonly CommentProblem[];
}

export interface StartRequest {
  /** Relative to the project, with `/`. */
  readonly file: string;
  /** Offsets of the commented text in the document. */
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface CommentWriteOptions {
  /** An AI agent writes the message. */
  readonly agent?: boolean;
}

export const COMMENTABLE = /\.(tex|ltx|tikz)$/i;

const EMAIL = /[^ <>()]+@[^ <>()]+\.[^ <>()]+/g;

/** A name without an email address: comment files are committed, and addresses do not belong in them. */
export function authorName(raw: string): string {
  const name = raw
    .replace(/<[^<>]*@[^<>]*>/g, '')
    .replace(EMAIL, (address) => address.slice(0, address.indexOf('@')))
    .replace(/\p{Cc}+/gu, ' ')
    .trim();
  return name.slice(0, MAX_NAME).trim();
}

function columnOf(text: string, offset: number): number {
  return offset - (text.lastIndexOf('\n', offset - 1) + 1);
}

/** 1-based line of `offset`. */
function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) line++;
  return line;
}

/**
 * The comment threads of a project's manuscript. Writes add one file each; nothing is changed or removed,
 * and nothing is committed. Kotlin: `engine/comments/CommentService.kt`.
 */
export class CommentService {
  private readonly store: CommentStore;

  constructor(private readonly workspace: AcadusWorkspace) {
    this.store = new CommentStore(workspace);
  }

  /** Every thread, without its place. */
  async threads(): Promise<{ threads: CommentThread[]; problems: CommentProblem[] }> {
    const read = await this.store.read();
    const problems = [...read.problems];
    const threads: CommentThread[] = [];
    for (const files of read.threads) {
      const thread = reduceThread(files.id, files.events);
      if (thread) threads.push(thread);
      else if (files.events.length > 0) {
        problems.push({
          file: `.acadus/comments/${files.id}`,
          reason: 'has no readable first comment',
        });
      }
    }
    return { threads, problems };
  }

  /** Every thread with a message left, placed in the documents as they are now. */
  async list(file?: string): Promise<CommentList> {
    const { threads, problems } = await this.threads();
    const texts = new Map<string, Promise<string | undefined>>();
    const located: LocatedThread[] = [];
    for (const thread of threads) {
      if (thread.deleted || (file !== undefined && thread.anchor.file !== file)) continue;
      let text = texts.get(thread.anchor.file);
      if (!text) {
        text = this.read(thread.anchor.file);
        texts.set(thread.anchor.file, text);
      }
      located.push(placed(thread, await text));
    }
    located.sort(
      (a, b) =>
        compare(a.anchor.file, b.anchor.file) ||
        (a.place?.start ?? Infinity) - (b.place?.start ?? Infinity) ||
        compare(a.createdAt, b.createdAt) ||
        compare(a.id, b.id),
    );
    return { threads: located, problems };
  }

  async thread(id: string): Promise<LocatedThread> {
    const thread = reduceThread(id, await this.store.events(id));
    if (!thread) throw new ToolError(`No comment thread has the id '${id.slice(0, 64)}'.`);
    return placed(thread, await this.read(thread.anchor.file));
  }

  /** Comment on a selection of a manuscript file. */
  async start(request: StartRequest, options: CommentWriteOptions = {}): Promise<LocatedThread> {
    const text = body(request.text);
    const source = await this.manuscript(request.file);
    const anchor = makeAnchor(request.file, source, request.start, request.end);
    if (!anchor) {
      throw new ToolError(
        'Select the text to comment on: at least one word, at most 4000 characters.',
      );
    }
    return await this.create(anchor, text, options);
  }

  /** Comment on a passage named by its words. `occurrence` picks one of several equal passages, from 1. */
  async startAtQuote(
    request: { file: string; quote: string; occurrence?: number | null; text: string },
    options: CommentWriteOptions = {},
  ): Promise<LocatedThread> {
    const source = await this.manuscript(request.file);
    const places = passages(source, request.quote);
    const count = places.length;
    if (count === 0) {
      throw new ToolError(
        `${request.file} does not contain that text. Pass it as the file has it.`,
      );
    }
    const chosen = request.occurrence ?? (count === 1 ? 1 : undefined);
    const place = chosen === undefined ? undefined : places[chosen - 1];
    if (!place) {
      throw new ToolError(
        `${request.file} has that text ${count} times. Pass occurrence, 1 to ${count}, or a longer quote.`,
      );
    }
    return await this.start({ file: request.file, ...place, text: request.text }, options);
  }

  async reply(
    thread: string,
    text: string,
    options: CommentWriteOptions = {},
  ): Promise<LocatedThread> {
    const written = body(text);
    return await this.append(thread, 'reply', options, () => ({ text: written }));
  }

  /** Change the text of an own message. For people only. */
  async edit(thread: string, message: string, text: string): Promise<LocatedThread> {
    const written = body(text);
    return await this.append(thread, 'edit', {}, (state, author) => {
      own(state, message, author);
      return { target: message, text: written };
    });
  }

  /** Delete an own message. Its text stays in the Git history. For people only. */
  async remove(thread: string, message: string): Promise<LocatedThread> {
    return await this.append(thread, 'delete', {}, (state, author) => {
      own(state, message, author);
      return { target: message };
    });
  }

  /** For people only. */
  async resolve(thread: string): Promise<LocatedThread> {
    return await this.append(thread, 'resolve', {}, () => ({}));
  }

  /** For people only. */
  async reopen(thread: string): Promise<LocatedThread> {
    return await this.append(thread, 'reopen', {}, () => ({}));
  }

  /** The Git `user.name` of the project, else the name of the operating system's user. */
  async author(agent = false): Promise<CommentAuthor> {
    const result = await this.workspace.platform.process.run({
      argv: ['git', 'config', '--get', 'user.name'],
      cwd: this.workspace.root,
      timeoutMs: 10_000,
    });
    let name = processSucceeded(result) ? authorName(result.stdout) : '';
    if (name === '') name = authorName(this.systemUser());
    return { name: name === '' ? 'unknown' : name, agent };
  }

  private systemUser(): string {
    const { env } = this.workspace.platform;
    const set = env.getEnv('USER') ?? env.getEnv('USERNAME');
    if (set) return set;
    try {
      return os.userInfo().username;
    } catch {
      return '';
    }
  }

  private async read(file: string): Promise<string | undefined> {
    if (!isSafeRelativePath(file)) return undefined;
    return await this.workspace.platform.documents
      .readText(this.workspace.resolve(file))
      .catch(() => undefined);
  }

  private async manuscript(file: string): Promise<string> {
    if (!isSafeRelativePath(file) || !COMMENTABLE.test(file)) {
      throw new ToolError('Comments belong to a .tex file of the project, named relative to it.');
    }
    const source = await this.read(file);
    if (source === undefined) throw new ToolError(`${file} cannot be read.`);
    return source;
  }

  private async create(
    anchor: CommentAnchor,
    text: string,
    options: CommentWriteOptions,
  ): Promise<LocatedThread> {
    if ((await this.store.read()).threads.length >= MAX_THREADS) {
      throw new ToolError(`The project has ${MAX_THREADS} comment threads, the most it can have.`);
    }
    const event = this.event('comment', await this.author(options.agent), [], { anchor, text });
    await this.write(event);
    return await this.thread(event.thread);
  }

  private async append(
    id: string,
    kind: CommentEventKind,
    options: CommentWriteOptions,
    fields: (thread: CommentThread, author: CommentAuthor) => Partial<CommentEvent>,
  ): Promise<LocatedThread> {
    const events = await this.store.events(id);
    const thread = reduceThread(id, events);
    if (!thread) throw new ToolError(`No comment thread has the id '${id.slice(0, 64)}'.`);
    if (events.length >= MAX_EVENTS_PER_THREAD) {
      throw new ToolError('This thread is full. Start a new one.');
    }
    const author = await this.author(options.agent);
    await this.write(this.event(kind, author, events, fields(thread, author), id));
    return await this.thread(id);
  }

  private event(
    kind: CommentEventKind,
    author: CommentAuthor,
    events: readonly CommentEvent[],
    fields: Partial<CommentEvent>,
    thread?: string,
  ): CommentEvent {
    // After everything the author has seen, also when another machine's clock runs ahead.
    const newest = events.reduce((time, event) => Math.max(time, Date.parse(event.at) || 0), 0);
    const at = new Date(Math.max(this.workspace.platform.clock.now(), newest + 1)).toISOString();
    const id = eventId(at, randomBytes(4).toString('hex'));
    return { ...fields, id, thread: thread ?? id, kind, at, author, seen: heads(events) };
  }

  private async write(event: CommentEvent): Promise<void> {
    await this.store.write(event);
    this.workspace.platform.events.emit('commentsChanged');
  }
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function body(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '') throw new ToolError('Write the text of the comment.');
  if (trimmed.length > MAX_TEXT) {
    throw new ToolError(`A comment has at most ${MAX_TEXT} characters.`);
  }
  return trimmed;
}

function own(thread: CommentThread, message: string, author: CommentAuthor): void {
  const found = thread.messages.find((m) => m.id === message && !m.deleted);
  if (!found) throw new ToolError('That message is not in the thread.');
  if (found.author.name !== author.name) {
    throw new ToolError(`Only ${found.author.name} can change that message.`);
  }
}

function placed(thread: CommentThread, text: string | undefined): LocatedThread {
  if (text === undefined) return { ...thread, place: null, lost: 'no file' };
  const found = locate(thread.anchor, text);
  if ('lost' in found) return { ...thread, place: null, lost: found.lost };
  const place = {
    start: found.start,
    end: found.end,
    current: found.changed ? text.slice(found.start, found.end) : null,
    line: lineOf(text, found.start),
    endLine: lineOf(text, found.end - 1),
    column: columnOf(text, found.start),
    endColumn: columnOf(text, found.end - 1) + 1,
  };
  return { ...thread, place, lost: null };
}

export const CommentServiceKey = serviceKey<CommentService>('acadus.comments');
