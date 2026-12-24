import * as vscode from 'vscode';
import type { AcadusWorkspace, ResultFacts } from '@acadus/core';
import { experimentIdFrom } from '../views/arguments';
import type { AcadusShell } from '../shell/AcadusShell';
import { commandTarget } from './arguments';
import { discussNow, offerDiscussion } from './discuss';
import {
  addToKnowledgeBase,
  connectAgentsToKnowledgeBase,
  openHostedKnowledgeBase,
  openKnowledgeBase,
  pullKnowledgeBases,
  setUpKnowledgeBase,
  syncKnowledgeBase,
} from './flows';
import {
  manageSubscriptions,
  refreshServerList,
  signInToServer,
  signOutOfServer,
  testServerConnection,
} from './accounts';
import { kbEnvironment, kbRuntime, trajectoryEnvironment } from './runtime';
import { activeFile, workspaceFor } from './targets';
import { showTrajectory, showTrajectoryForFile } from './trajectory/flows';

/** Run `work` for the workspace a command was given, when there is one. */
async function withWorkspace<T>(
  shell: AcadusShell,
  argument: unknown,
  rest: readonly unknown[],
  work: (workspace: AcadusWorkspace) => Promise<T>,
  options: { allowUntracked?: boolean } = {},
): Promise<T | undefined> {
  const workspace = await workspaceFor(shell, commandTarget(argument, rest), argument, options);
  return workspace ? await work(workspace) : undefined;
}

/** {@link withWorkspace} for the knowledge base commands, which also work in a folder that is no Acadus project. */
function withKnowledgeBaseFolder<T>(
  shell: AcadusShell,
  argument: unknown,
  rest: readonly unknown[],
  work: (workspace: AcadusWorkspace) => Promise<T>,
): Promise<T | undefined> {
  return withWorkspace(shell, argument, rest, work, { allowUntracked: true });
}

/** The handlers of the knowledge base commands, the trajectory commands and Discuss Result. */
export const KB_HANDLERS = {
  'acadus.knowledgeBase.open': (shell: AcadusShell, argument?: unknown) =>
    withKnowledgeBaseFolder(shell, argument, [], (ws) =>
      openKnowledgeBase(kbEnvironment(shell, ws)),
    ),
  'acadus.knowledgeBase.setUp': (shell: AcadusShell, argument?: unknown) =>
    withKnowledgeBaseFolder(shell, argument, [], (ws) =>
      setUpKnowledgeBase(kbEnvironment(shell, ws)),
    ),
  'acadus.knowledgeBase.openHosted': (shell: AcadusShell, argument?: unknown) =>
    withKnowledgeBaseFolder(shell, argument, [], (ws) =>
      openHostedKnowledgeBase(kbEnvironment(shell, ws)),
    ),
  'acadus.knowledgeBase.sync': (shell: AcadusShell, argument?: unknown) =>
    withKnowledgeBaseFolder(shell, argument, [], (ws) =>
      syncKnowledgeBase(kbEnvironment(shell, ws)),
    ),
  'acadus.knowledgeBase.pull': (shell: AcadusShell, argument?: unknown) =>
    withKnowledgeBaseFolder(shell, argument, [], (ws) =>
      pullKnowledgeBases(kbEnvironment(shell, ws)),
    ),
  'acadus.knowledgeBase.connectAgents': (shell: AcadusShell, argument?: unknown) =>
    withKnowledgeBaseFolder(shell, argument, [], (ws) =>
      connectAgentsToKnowledgeBase(kbEnvironment(shell, ws)),
    ),
  /** The explorer passes the clicked file and then every selected one. */
  'acadus.knowledgeBase.add': (shell: AcadusShell, clicked?: unknown, selected?: unknown) =>
    withKnowledgeBaseFolder(shell, clicked, [selected], async (ws) => {
      const target = commandTarget(clicked, [selected]);
      const files = target.uris.filter((uri) => uri.scheme === 'file').map((uri) => uri.fsPath);
      await addToKnowledgeBase(kbEnvironment(shell, ws), files);
    }),
  'acadus.knowledgeBase.reload': async (shell: AcadusShell) => {
    const tab = kbRuntime(shell).tabs.current();
    if (tab) await tab.reload();
    else await vscode.commands.executeCommand('acadus.knowledgeBase.open');
  },
  'acadus.knowledgeBase.openInBrowser': async (shell: AcadusShell) => {
    const tab = kbRuntime(shell).tabs.current();
    if (tab) await tab.openInBrowser();
    else await vscode.commands.executeCommand('acadus.knowledgeBase.open');
  },
  'acadus.knowledgeBase.signIn': (shell: AcadusShell, argument?: unknown) =>
    withKnowledgeBaseFolder(shell, argument, [], (ws) => signInToServer(ws)),
  'acadus.knowledgeBase.signOut': (shell: AcadusShell, argument?: unknown) =>
    withKnowledgeBaseFolder(shell, argument, [], (ws) => signOutOfServer(ws)),
  'acadus.knowledgeBase.manageSubscriptions': (shell: AcadusShell, argument?: unknown) =>
    withKnowledgeBaseFolder(shell, argument, [], (ws) => manageSubscriptions(ws)),
  'acadus.knowledgeBase.testConnection': (shell: AcadusShell, argument?: unknown) =>
    withKnowledgeBaseFolder(shell, argument, [], (ws) => testServerConnection(ws)),
  'acadus.knowledgeBase.refreshList': (shell: AcadusShell, argument?: unknown) =>
    withKnowledgeBaseFolder(shell, argument, [], (ws) => refreshServerList(ws)),

  /**
   * Idea Trajectory. With an idea id (the knowledge base tab, an agent) it shows that idea. Otherwise it uses the
   * idea of the file the command was given (a plan, a record, an experiment, or the one open in the editor), and
   * lists the knowledge base's ideas when there is none.
   */
  'acadus.trajectory.show': (shell: AcadusShell, argument?: unknown) =>
    withKnowledgeBaseFolder(shell, argument, [], async (ws) => {
      const target = commandTarget(argument);
      const experiment = experimentIdFrom(argument);
      const file =
        target.uri?.fsPath ??
        (experiment ? ws.resolve(`.acadus/experiments/${experiment}.yaml`) : activeFile());
      await showTrajectory(trajectoryEnvironment(shell, ws), {
        ...(target.ideaId !== undefined ? { ideaId: target.ideaId } : {}),
        ...(file !== undefined ? { file } : {}),
      });
    }),
  'acadus.trajectory.showForFile': (shell: AcadusShell, argument?: unknown) =>
    withWorkspace(shell, argument, [], async (ws) => {
      const file = commandTarget(argument).uri?.fsPath ?? activeFile();
      if (file === undefined) return;
      await showTrajectoryForFile(trajectoryEnvironment(shell, ws), file);
    }),
  /** From the context menu of a row: the page names the idea and the row. */
  'acadus.trajectory.openTarget': async (shell: AcadusShell, context?: unknown) => {
    const bag =
      typeof context === 'object' && context !== null ? (context as Record<string, unknown>) : {};
    const ideaId = bag['ideaId'];
    const index = bag['eventIndex'];
    if (typeof ideaId !== 'string' || typeof index !== 'number') return false;
    return await kbRuntime(shell).trajectories.controllerFor(ideaId)?.openFromMenu(index);
  },
  'acadus.trajectory.reload': async (shell: AcadusShell, argument?: unknown) => {
    const ideaId = commandTarget(argument).ideaId;
    const controller = ideaId ? kbRuntime(shell).trajectories.controllerFor(ideaId) : undefined;
    if (controller) await controller.reloadNow();
  },

  /**
   * Discuss a result in a new session of the knowledge base. The argument names the result (`{ resultId, outcome?,
   * statement?, tests?, message? }`); without one the command asks for its id. With a `message` (a result was just
   * recorded) the person is first told and offered Discuss this result. The flow asks before anything that costs money.
   */
  'acadus.discussResult': (shell: AcadusShell, argument?: unknown) =>
    withWorkspace(shell, argument, [], async (ws) => {
      const facts = await resultFacts(ws, argument);
      if (!facts) return;
      // A caller that has just recorded the result passes `message`: the person is told, and offered the discussion.
      const message =
        typeof argument === 'object' && argument !== null
          ? (argument as { message?: unknown }).message
          : undefined;
      if (typeof message === 'string' && message !== '') {
        await offerDiscussion(shell, ws, message, facts);
      } else await discussNow(shell, ws, facts);
    }),
};

function optional<K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> {
  return (value === undefined ? {} : { [key]: value }) as Partial<Record<K, string>>;
}

async function resultFacts(
  workspace: AcadusWorkspace,
  argument: unknown,
): Promise<ResultFacts | undefined> {
  const bag =
    typeof argument === 'object' && argument !== null ? (argument as Record<string, unknown>) : {};
  const text = (key: string): string | undefined => {
    const value = bag[key];
    return typeof value === 'string' && value !== '' ? value : undefined;
  };
  let resultId = text('resultId') ?? (typeof argument === 'string' ? argument : undefined);
  if (resultId === undefined) {
    resultId = (
      await workspace.platform.prompts.input({
        title: 'Discuss a result',
        prompt: 'The id of the result, for example result-triage-cut-latency-q7m2xa.',
        validate: (value) =>
          /^result-[a-z0-9-]+$/.test(value.trim()) ? undefined : 'Enter a result id.',
      })
    )?.trim();
  }
  if (resultId === undefined) return undefined;
  return {
    resultId,
    ...optional('outcome', text('outcome')),
    ...optional('statement', text('statement')),
    ...optional('tests', text('tests')),
  };
}
