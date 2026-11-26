import * as vscode from 'vscode';
import type { PythonEnvironmentsPort } from './PythonInterpreterLocator';

const PYTHON_EXTENSION_ID = 'ms-python.python';

interface EnvironmentPathLike {
  readonly id: string;
  readonly path: string;
}
interface ResolvedEnvironmentLike {
  readonly executable: { readonly uri: vscode.Uri | undefined };
}
interface PythonEnvironmentsApiLike {
  getActiveEnvironmentPath(resource?: vscode.Uri): EnvironmentPathLike;
  resolveEnvironment(
    environment: EnvironmentPathLike | string,
  ): Promise<ResolvedEnvironmentLike | undefined>;
  readonly onDidChangeActiveEnvironmentPath: vscode.Event<
    EnvironmentPathLike & { readonly resource: vscode.WorkspaceFolder | undefined }
  >;
  readonly onDidChangeEnvironments: vscode.Event<unknown>;
}
interface PythonExtensionExports {
  readonly environments?: PythonEnvironmentsApiLike;
}

/** The Python extension's environment API, or `undefined` when it is missing or not active. */
function environments(): PythonEnvironmentsApiLike | undefined {
  const extension = vscode.extensions.getExtension<PythonExtensionExports>(PYTHON_EXTENSION_ID);
  return extension?.isActive ? extension.exports.environments : undefined;
}

/** {@link PythonEnvironmentsPort} over the Python extension's exports. */
export function createVscodePythonPort(): PythonEnvironmentsPort {
  return {
    isReady: () => environments() !== undefined,
    requestActivation() {
      const extension = vscode.extensions.getExtension(PYTHON_EXTENSION_ID);
      if (extension && !extension.isActive)
        void Promise.resolve(extension.activate()).catch(() => undefined);
    },
    activeEnvironmentPath(folderRoot) {
      const path = environments()?.getActiveEnvironmentPath(vscode.Uri.file(folderRoot));
      return path ? { id: path.id, path: path.path } : undefined;
    },
    async resolveExecutable(environment) {
      const resolved = await environments()?.resolveEnvironment(environment);
      const uri = resolved?.executable.uri;
      return uri?.scheme === 'file' ? uri.fsPath : undefined;
    },
    onDidChange(listener) {
      const api = environments();
      const subscriptions: vscode.Disposable[] = [];
      if (api) {
        subscriptions.push(
          api.onDidChangeActiveEnvironmentPath((change) =>
            listener({
              ...(change.resource ? { folderRoot: change.resource.uri.fsPath } : {}),
              environment: { id: change.id, path: change.path },
            }),
          ),
          api.onDidChangeEnvironments(() => listener({})),
        );
      }
      return {
        dispose() {
          for (const subscription of subscriptions) subscription.dispose();
        },
      };
    },
  };
}
