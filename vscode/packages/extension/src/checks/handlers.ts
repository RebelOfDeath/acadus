import { notAvailableMessage } from '../commands/CommandRegistry';
import { targetWorkspace } from '../commands/targets';
import type { AcadusShell } from '../shell/AcadusShell';
import {
  type CheckNotice,
  checkAgentEngine,
  engineIds,
  testRewriteConnection,
  testZoteroConnection,
  validateLatexToolchain,
} from './checks';

async function show(shell: AcadusShell, notice: CheckNotice): Promise<void> {
  const answer = await shell.platform.prompts.notify(notice);
  if (answer === 'install-toolchain') await shell.commands.run('acadus.latex.installToolchain', []);
  if (answer === 'open-settings') await shell.commands.run('acadus.openSettings', []);
}

/** Run a check for the target folder under a progress display and show its notice. */
function check(
  title: string,
  run: (workspace: Parameters<typeof validateLatexToolchain>[0]) => Promise<CheckNotice>,
) {
  return async (shell: AcadusShell, argument?: unknown): Promise<void> => {
    const workspace = await targetWorkspace(shell, argument);
    if (!workspace) return;
    try {
      const notice = await shell.platform.prompts.withProgress(
        { title, location: 'window', cancellable: false },
        () => run(workspace),
      );
      await show(shell, notice);
    } catch (error) {
      await shell.platform.prompts.notify({
        level: 'info',
        message: notAvailableMessage(`Acadus: ${title}`),
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  };
}

async function checkEngine(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(shell, argument);
  if (!workspace) return;
  const ids = engineIds(workspace);
  const id =
    typeof argument === 'string' && ids.includes(argument)
      ? argument
      : await shell.platform.prompts.pick(
          ids.map((value) => ({ value, label: value })),
          { title: 'Check which agent engine?' },
        );
  if (id === undefined) return;
  const notice = await shell.platform.prompts.withProgress(
    { title: `Checking ${id}`, location: 'window', cancellable: true },
    () => checkAgentEngine(workspace, id),
  );
  await show(shell, notice);
}

export const checkHandlers = {
  'acadus.latex.validateToolchain': check('Validate LaTeX Toolchain', validateLatexToolchain),
  'acadus.zotero.testConnection': check('Test Zotero Connection', testZoteroConnection),
  'acadus.rewrite.testConnection': check('Test AI Rewrite Connection', testRewriteConnection),
  'acadus.agents.checkEngine': checkEngine,
} as const;
