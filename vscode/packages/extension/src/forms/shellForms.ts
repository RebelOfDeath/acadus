import type { AcadusShell } from '../shell/AcadusShell';
import { registerForms, type FormsService } from './registerForms';

const formsByShell = new WeakMap<AcadusShell, FormsService>();

/**
 * The webview forms of this window, created on first use. Other workstreams call this to open a form:
 * `formsOf(shell).recordResult(data)`, `.feedback(data)`, `.explainFreshness(...)` and the others of
 * {@link FormsService}.
 */
export function formsOf(shell: AcadusShell): FormsService {
  let forms = formsByShell.get(shell);
  if (!forms) {
    forms = registerForms({
      extensionUri: shell.context.extensionUri,
      subscriptions: shell.context.subscriptions,
      log: shell.log,
    });
    formsByShell.set(shell, forms);
  }
  return forms;
}
