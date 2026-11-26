import type * as vscode from 'vscode';
import type { AcadusShell } from '../shell/AcadusShell';
import { LmEngineRegistrar } from './LmEngineRegistrar';
import { createVscodeLanguageModelPort } from './vscodeLanguageModelPort';
import { VsCodeLmEngine } from './VsCodeLmEngine';

export { LmEngineRegistrar } from './LmEngineRegistrar';
export { VSCODE_LM_CAPABILITIES, VSCODE_LM_ENGINE_ID, VsCodeLmEngine } from './VsCodeLmEngine';
export type { LanguageModelPort } from './LanguageModelPort';

/** The activator's handle: dispose it to unregister the engine; `refresh` re-checks models and workspaces. */
export interface LmEngineActivation extends vscode.Disposable {
  refresh(): Promise<void>;
}

/**
 * Registers the `vscode-lm` engine (parity item AGT-15) in the engine registry of every Acadus workspace
 * while the editor offers a language model. The first check runs after activation returns, so activation
 * does no model listing. It repeats when models change and when workspaces are added or removed; call
 * `refresh()` after the agents service registers late.
 */
export function activateLmEngine(shell: AcadusShell): LmEngineActivation {
  const port = createVscodeLanguageModelPort();
  const registrar = new LmEngineRegistrar(port, new VsCodeLmEngine(port), {
    list: () => shell.workspaces.list(),
    onDidChange: shell.workspaces.onDidChange,
  });
  setTimeout(() => void registrar.refresh(), 0);
  return { refresh: () => registrar.refresh(), dispose: () => registrar.dispose() };
}
