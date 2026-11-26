import type { AcadusWorkspace } from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';
import type { StartupTask } from '../shell/startup';

/** What the startup step needs from the running editor features. Set by `activateEditor`. */
export const editorRuntime: { start?: (workspace: AcadusWorkspace) => Promise<void> } = {};

/**
 * The startup step of a tracked folder: compute the editor state once the graph and the staleness exist.
 * Until then the providers show nothing (an unfinished graph would make every binding look unknown). It lives
 * apart from the providers so the shell's startup list does not load the editor API.
 */
export const editorStartupTask: StartupTask = {
  name: 'editor state',
  async run(_shell: AcadusShell, workspace: AcadusWorkspace) {
    await editorRuntime.start?.(workspace);
  },
};
