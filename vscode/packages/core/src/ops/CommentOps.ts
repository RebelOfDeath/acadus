import { CommentServiceKey, type LocatedThread } from '../comments/CommentService';
import type { AcadusWorkspace } from '../contracts/workspace';
import { requireAcadusProject } from './support';

/** Kotlin: `CommentMessageInfo`. */
export interface CommentMessageInfo {
  id: string;
  author: string;
  agent: boolean;
  at: string;
  text: string;
  edited: boolean;
  deleted: boolean;
}

/** Kotlin: `CommentThreadInfo`. */
export interface CommentThreadInfo {
  id: string;
  file: string;
  line: number | null;
  status: string;
  textRemoved: boolean;
  textChanged: boolean;
  /** The text as it was commented on. */
  quote: string;
  /** What stands there now, when the text was changed. */
  currentText: string | null;
  messages: CommentMessageInfo[];
}

/** Kotlin: `CommentThreadList`. */
export interface CommentThreadList {
  threads: CommentThreadInfo[];
  problems: string[];
}

export function threadInfo(thread: LocatedThread): CommentThreadInfo {
  return {
    id: thread.id,
    file: thread.anchor.file,
    line: thread.place?.line ?? null,
    status: thread.status,
    textRemoved: thread.place === null,
    textChanged: (thread.place?.current ?? null) !== null,
    quote: thread.anchor.quote,
    currentText: thread.place?.current ?? null,
    messages: thread.messages.map((m) => ({
      id: m.id,
      author: m.author.name,
      agent: m.author.agent,
      at: m.at,
      text: m.text,
      edited: m.edited,
      deleted: m.deleted,
    })),
  };
}

/**
 * The comments on the manuscript, as an agent sees them: it can list, read, start and reply, and what it
 * writes is marked as from an agent. Resolving, reopening, editing and deleting are for people.
 * Kotlin: `CommentOps` of `mcp/CommentsToolset.kt`.
 */
export class CommentOps {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private async service() {
    await requireAcadusProject(this.workspace);
    return this.workspace.get(CommentServiceKey);
  }

  async list(file: string, threadId: string, includeResolved: boolean): Promise<CommentThreadList> {
    const service = await this.service();
    if (threadId.trim() !== '') {
      return { threads: [threadInfo(await service.thread(threadId.trim()))], problems: [] };
    }
    const list = await service.list(file.trim() === '' ? undefined : file.trim());
    return {
      threads: list.threads
        .filter((thread) => includeResolved || thread.status !== 'resolved')
        .map(threadInfo),
      problems: list.problems.map((p) => `${p.file} ${p.reason}`),
    };
  }

  async start(
    file: string,
    quote: string,
    text: string,
    occurrence: number | null,
  ): Promise<CommentThreadInfo> {
    const service = await this.service();
    return threadInfo(
      await service.startAtQuote({ file: file.trim(), quote, occurrence, text }, { agent: true }),
    );
  }

  async reply(threadId: string, text: string): Promise<CommentThreadInfo> {
    const service = await this.service();
    return threadInfo(await service.reply(threadId.trim(), text, { agent: true }));
  }
}
