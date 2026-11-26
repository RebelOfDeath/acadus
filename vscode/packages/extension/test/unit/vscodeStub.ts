/**
 * Stand-in for the `vscode` module under vitest. Importing a module that uses the editor API works; calling
 * the API throws a clear error. Real behaviour is covered by the integration tests in test/suite.
 */
function missing(name: string): never {
  throw new Error(`vscode.${name} is not available in unit tests. Use the integration tests.`);
}

function member(name: string): unknown {
  return new Proxy(function () {}, {
    apply: () => missing(name),
    construct: () => missing(name),
    get: (_target, inner) => (inner === 'prototype' ? {} : missing(`${name}.${String(inner)}`)),
  });
}

const stub: Record<string, unknown> = new Proxy(
  {},
  {
    get(_target, property) {
      if (property === '__esModule' || property === 'then') return undefined;
      return member(String(property));
    },
    has: () => true,
  },
);

export default stub;
export const window = member('window');
export const workspace = member('workspace');
export const commands = member('commands');
export const extensions = member('extensions');
export const env = member('env');
export const Uri = member('Uri');
export const EventEmitter = member('EventEmitter');
export const Disposable = member('Disposable');
export const RelativePattern = member('RelativePattern');
export const ThemeColor = member('ThemeColor');
export const StatusBarAlignment = member('StatusBarAlignment');
export const ProgressLocation = member('ProgressLocation');
export const ConfigurationTarget = member('ConfigurationTarget');
export const EndOfLine = member('EndOfLine');
export const FileType = member('FileType');
export const Range = member('Range');
export const WorkspaceEdit = member('WorkspaceEdit');
