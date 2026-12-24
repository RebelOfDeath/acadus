import type { CommentsController } from './controller';

/** The controller of the window, set while the editor area is active; the command handlers use it. */
export const commentsRuntime: { current?: CommentsController } = {};
