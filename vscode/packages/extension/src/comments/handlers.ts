import type { CommandHandler } from '../commands/CommandRegistry';
import type { AcadusShell } from '../shell/AcadusShell';
import type { CommentsController } from './controller';
import { commentsRuntime } from './runtime';

type Run = (comments: CommentsController, argument: unknown) => Promise<void>;

function handler(title: string, run: Run): CommandHandler<AcadusShell> {
  return async (shell, argument) => {
    const comments = commentsRuntime.current;
    if (!comments) return;
    try {
      await run(comments, argument);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      shell.log.error(`${title} failed: ${text}`);
      await shell.platform.prompts.notify({ level: 'error', message: `${title} failed: ${text}` });
    }
  };
}

export const commentHandlers: Readonly<Record<string, CommandHandler<AcadusShell>>> = {
  'acadus.comments.add': handler('Comment on Selection', (c) => c.add()),
  'acadus.comments.show': handler('Show Comment Threads', (c) => c.showAll()),
  'acadus.comments.create': handler('Comment', (c, a) => c.reply(a)),
  'acadus.comments.reply': handler('Reply', (c, a) => c.reply(a)),
  'acadus.comments.resolve': handler('Resolve Thread', (c, a) => c.setResolved(a, true)),
  'acadus.comments.reopen': handler('Reopen Thread', (c, a) => c.setResolved(a, false)),
  'acadus.comments.edit': handler('Edit Comment', (c, a) => c.edit(a)),
  'acadus.comments.save': handler('Save Comment', (c, a) => c.save(a)),
  'acadus.comments.cancel': handler('Cancel Editing', (c, a) => c.cancel(a)),
  'acadus.comments.delete': handler('Delete Comment', (c, a) => c.remove(a)),
};
