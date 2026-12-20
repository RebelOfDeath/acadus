import * as vscode from 'vscode';
import type { AcadusWorkspace, Disposable } from '@acadus/core';
import type { AcadusShell } from '../shell/AcadusShell';
import { BANNER_SELECTOR, BannerCodeLensProvider } from './codeLens';
import { MergedOffer } from './flows';

/**
 * The implementation feature: the banners of plan files and implementation records as CodeLenses (parity items
 * XC-25), and the offer to mark a plan implemented once its branch is merged (XC-52), which follows the git
 * changes the shell reports for each tracked folder. The commands load on first use.
 */
export function activateImplementation(shell: AcadusShell): vscode.Disposable {
  const provider = new BannerCodeLensProvider(shell);
  const registration = vscode.languages.registerCodeLensProvider(BANNER_SELECTOR, provider);
  const offers = new Map<string, Disposable>();

  const follow = (workspace: AcadusWorkspace): void => {
    if (offers.has(workspace.root)) return;
    let offer: MergedOffer | undefined;
    const subscription = workspace.platform.events.on('gitChanged', () => {
      void import('../kb/runtime').then(({ implementationEnvironment }) => {
        offer ??= new MergedOffer(implementationEnvironment(shell, workspace));
        return offer.check();
      });
    });
    offers.set(workspace.root, subscription);
  };
  const sync = (): void => {
    const current = new Set(shell.workspaces.list().map((workspace) => workspace.root));
    for (const workspace of shell.workspaces.list()) follow(workspace);
    for (const [root, subscription] of [...offers]) {
      if (current.has(root)) continue;
      subscription.dispose();
      offers.delete(root);
    }
    provider.refreshSoon();
  };
  const changes = shell.workspaces.onDidChange(sync);
  sync();

  return new vscode.Disposable(() => {
    changes.dispose();
    registration.dispose();
    provider.dispose();
    for (const subscription of offers.values()) subscription.dispose();
    offers.clear();
  });
}
