import * as vscode from 'vscode';
import { type AcadusWorkspace, KnowledgeBaseServiceKey, type Operation } from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';
import { feedbackData, keptDrafts } from '../implementation/feedbackForm';
import { registerForms, type FormsService } from '../forms';
import { reviewOf } from '../review';
import type { ShowReview } from '../implementation/branchDiff';
import type { ImplementationFlowEnvironment } from '../implementation/flows';
import type { KbFlowEnvironment } from './flows';
import { KB_EXCLUSIONS, withExclusion } from './exclusions';
import { KnowledgeBaseTabs } from './KnowledgeBaseTabs';
import type { TrajectoryFlowEnvironment } from './trajectory/flows';
import { TrajectoryPanels } from './trajectory/TrajectoryPanels';

/**
 * Show a diff for reading: the review editor in read-only mode when the review feature is active, else the
 * review of `Prompts` (which then offers its accept controls, and whose result is dropped).
 */
export function showReviewForReading(shell: AcadusShell): ShowReview {
  return (request) => {
    try {
      return reviewOf(shell).review(request, { readOnly: true });
    } catch {
      // The review editor has not activated: the review of `Prompts` shows the same files with its accept controls.
      return shell.platform.prompts.review(request);
    }
  };
}

/** The editor-side objects of the knowledge base, the trajectory and the implementation features, made on first use. */
export class KbRuntime implements vscode.Disposable {
  readonly tabs: KnowledgeBaseTabs;
  readonly trajectories: TrajectoryPanels;
  private formsService: FormsService | undefined;

  constructor(private readonly shell: AcadusShell) {
    this.tabs = new KnowledgeBaseTabs(shell);
    this.trajectories = new TrajectoryPanels(shell, (workspace) =>
      trajectoryEnvironment(shell, workspace),
    );
  }

  /** The webview forms of the forms area (the feedback form), made on first use. */
  get forms(): FormsService {
    this.formsService ??= registerForms({
      extensionUri: this.shell.context.extensionUri,
      subscriptions: this.shell.context.subscriptions,
      log: this.shell.log,
    });
    return this.formsService;
  }

  dispose(): void {
    this.tabs.dispose();
    this.trajectories.dispose();
  }
}

/**
 * The runtime hangs off the shell under a registered symbol. The integration tests are bundled apart from the
 * extension, so they reach the live runtime through the shell they read from the extension's exports and not
 * through a module of their own.
 */
export const KB_RUNTIME = Symbol.for('acadus.kb.runtime');

type ShellWithRuntime = AcadusShell & { [KB_RUNTIME]?: KbRuntime };

/** The runtime of this shell. It is disposed with the extension. */
export function kbRuntime(shell: AcadusShell): KbRuntime {
  const holder = shell as ShellWithRuntime;
  let runtime = holder[KB_RUNTIME];
  if (!runtime) {
    runtime = new KbRuntime(shell);
    holder[KB_RUNTIME] = runtime;
    shell.context.subscriptions.push(runtime);
  }
  return runtime;
}

async function openDocument(absolutePath: string): Promise<void> {
  await vscode.window.showTextDocument(vscode.Uri.file(absolutePath), { preview: false });
}

export function kbEnvironment(shell: AcadusShell, workspace: AcadusWorkspace): KbFlowEnvironment {
  return {
    workspace,
    openTab: (route, hosted) => kbRuntime(shell).tabs.open(workspace, route ?? '', hosted),
    copyToClipboard: (text) => vscode.env.clipboard.writeText(text),
    hideDerivedFolder: async () => {
      const folder = vscode.Uri.file(workspace.root);
      for (const { section, key, pattern } of KB_EXCLUSIONS) {
        const config = vscode.workspace.getConfiguration(section, folder);
        const current = config.inspect<Record<string, boolean>>(key)?.workspaceFolderValue;
        const next = withExclusion(current, pattern);
        if (next) await config.update(key, next, vscode.ConfigurationTarget.WorkspaceFolder);
      }
    },
    runCommand: (id, ...args) => vscode.commands.executeCommand(id, ...args),
    chooseFolder: async (title) => {
      const chosen = await vscode.window.showOpenDialog({
        title,
        openLabel: 'Link',
        canSelectFolders: true,
        canSelectFiles: false,
        canSelectMany: false,
        defaultUri: vscode.Uri.file(workspace.root),
      });
      return chosen?.[0]?.fsPath;
    },
  };
}

export function trajectoryEnvironment(
  shell: AcadusShell,
  workspace: AcadusWorkspace,
): TrajectoryFlowEnvironment {
  return {
    workspace,
    showTrajectory: (trajectory) => kbRuntime(shell).trajectories.show(workspace, trajectory),
    openKnowledgeBase: (route) => kbRuntime(shell).tabs.open(workspace, route),
    openFile: openDocument,
    showExperiment: async (id) => {
      // The Experiments view with the experiment selected; the file when the view cannot show it (the built-in
      // runner, an experiment acadus-exp does not list, a build without the view).
      if (shell.commands.isWired('acadus.experiments.reveal')) {
        const revealed = await vscode.commands.executeCommand('acadus.experiments.reveal', {
          experimentId: id,
        });
        if (revealed === true) return true;
      }
      const file = workspace.resolve(`.acadus/experiments/${id}.yaml`);
      const stat = await workspace.platform.fs.stat(file).catch(() => undefined);
      if (stat?.type !== 'file') return false;
      await openDocument(file);
      return true;
    },
    openRunLogs: async (runId) => {
      if (!shell.commands.isWired('acadus.openRunLogs')) return false;
      return (await vscode.commands.executeCommand('acadus.openRunLogs', runId)) !== false;
    },
    showReview: showReviewForReading(shell),
  };
}

export function implementationEnvironment(
  shell: AcadusShell,
  workspace: AcadusWorkspace,
): ImplementationFlowEnvironment {
  return {
    workspace,
    listIdeas: (operation: Operation) =>
      workspace.get(KnowledgeBaseServiceKey).ideas(100, operation),
    openFile: openDocument,
    feedbackForm: async (_plan, drafts) =>
      keptDrafts(drafts, await kbRuntime(shell).forms.feedback(feedbackData(drafts))),
    showReview: showReviewForReading(shell),
  };
}
