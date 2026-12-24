import { bool, optNum, str } from '../args';
import { CommentOps } from '../CommentOps';
import type { ToolHandlers } from '../ToolContext';

/** Handlers of the comments toolset. Kotlin: `AcadusCommentsToolset`. */
export const commentsTools: ToolHandlers = {
  acadus_comments_list: (ctx, args) =>
    new CommentOps(ctx.workspace).list(
      str(args, 'file'),
      str(args, 'threadId'),
      bool(args, 'includeResolved'),
    ),

  acadus_comments_start: (ctx, args) =>
    new CommentOps(ctx.workspace).start(
      str(args, 'file'),
      str(args, 'quote'),
      str(args, 'text'),
      optNum(args, 'occurrence'),
    ),

  acadus_comments_reply: (ctx, args) =>
    new CommentOps(ctx.workspace).reply(str(args, 'threadId'), str(args, 'text')),
};
