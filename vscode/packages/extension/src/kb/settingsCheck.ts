import type { AcadusWorkspace } from '@acadus/core';
import { TitledNotifier } from './background';
import { KB_TITLE } from './texts';
import { kbSettingsProblems } from './validate';

/**
 * Tells the person what is wrong with the knowledge base settings when one of them changes (parity item KB-37),
 * once for each distinct problem of a folder, and again after the problem was fixed and came back.
 */
export class KbSettingsReporter {
  private readonly shown = new Map<string, string>();

  /** Check the settings of `workspace` now. Returns the message shown, if any. */
  check(workspace: AcadusWorkspace): string | undefined {
    const [problem] = kbSettingsProblems(workspace.platform.settings);
    if (problem === undefined) {
      this.shown.delete(workspace.root);
      return undefined;
    }
    if (this.shown.get(workspace.root) === problem) return undefined;
    this.shown.set(workspace.root, problem);
    void new TitledNotifier(workspace.platform.prompts, KB_TITLE).notify(problem, 'warning');
    return problem;
  }

  forget(workspace: AcadusWorkspace): void {
    this.shown.delete(workspace.root);
  }
}
