import path from 'node:path';
import type { AcadusWorkspace } from '../contracts/workspace';
import {
  type CommentEvent,
  COMMENTS_DIR,
  formatEvent,
  isId,
  MAX_EVENTS_PER_THREAD,
  MAX_FILE_BYTES,
  MAX_THREADS,
  parseEvent,
} from './format';

/** A file that was left as it is and does not count. */
export interface CommentProblem {
  /** Relative to the project. */
  readonly file: string;
  readonly reason: string;
}

export interface ThreadFiles {
  readonly id: string;
  readonly events: CommentEvent[];
}

/**
 * Reads and writes the event files. It never changes or deletes one: a file it cannot read is reported.
 * Symbolic links are not followed. Kotlin: `engine/comments/CommentStore.kt`.
 */
export class CommentStore {
  constructor(private readonly workspace: AcadusWorkspace) {}

  async read(): Promise<{ threads: ThreadFiles[]; problems: CommentProblem[] }> {
    const { fs } = this.workspace.platform;
    const root = this.workspace.resolve(COMMENTS_DIR);
    const problems: CommentProblem[] = [];
    const threads: ThreadFiles[] = [];
    if ((await fs.lstat(root))?.type !== 'directory') return { threads, problems };
    const folders = (await fs.readDir(root))
      .filter((entry) => !entry.name.startsWith('.'))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const folder of folders.slice(0, MAX_THREADS)) {
      const where = `${COMMENTS_DIR}/${folder.name}`;
      if (folder.type !== 'directory' || !isId(folder.name)) {
        problems.push({ file: where, reason: 'is not a thread folder' });
        continue;
      }
      threads.push({ id: folder.name, events: await this.events(folder.name, problems) });
    }
    if (folders.length > MAX_THREADS) {
      problems.push({ file: COMMENTS_DIR, reason: `has more than ${MAX_THREADS} threads` });
    }
    return { threads, problems };
  }

  /** The events of one thread. */
  async events(thread: string, problems: CommentProblem[] = []): Promise<CommentEvent[]> {
    const { fs } = this.workspace.platform;
    if (!isId(thread)) return [];
    const dir = this.workspace.resolve(COMMENTS_DIR, thread);
    if ((await fs.lstat(dir))?.type !== 'directory') return [];
    const events: CommentEvent[] = [];
    const files = (await fs.readDir(dir))
      // Temporary files of atomic writes and files of the operating system.
      .filter((entry) => !entry.name.startsWith('.'))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of files.slice(0, MAX_EVENTS_PER_THREAD)) {
      const where = `${COMMENTS_DIR}/${thread}/${entry.name}`;
      const id = entry.name.endsWith('.json') ? entry.name.slice(0, -'.json'.length) : '';
      if (entry.type !== 'file' || !isId(id)) {
        problems.push({ file: where, reason: 'is not a comment file' });
        continue;
      }
      const file = path.join(dir, entry.name);
      const size = (await fs.stat(file))?.size ?? 0;
      if (size > MAX_FILE_BYTES) {
        problems.push({ file: where, reason: 'is too large' });
        continue;
      }
      const text = await fs.readText(file).catch(() => undefined);
      const parsed =
        text === undefined ? { problem: 'cannot be read' } : parseEvent(text, thread, id);
      if ('problem' in parsed) problems.push({ file: where, reason: parsed.problem });
      else events.push(parsed.event);
    }
    if (files.length > MAX_EVENTS_PER_THREAD) {
      problems.push({
        file: `${COMMENTS_DIR}/${thread}`,
        reason: `has more than ${MAX_EVENTS_PER_THREAD} files`,
      });
    }
    return events;
  }

  async write(event: CommentEvent): Promise<void> {
    const file = this.workspace.resolve(COMMENTS_DIR, event.thread, `${event.id}.json`);
    await this.workspace.platform.fs.writeFileAtomic(file, formatEvent(event));
  }
}
