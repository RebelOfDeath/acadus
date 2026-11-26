import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  type AcadusWorkspace,
  DirectoryResources,
  EventBusImpl,
  FileDocuments,
  type FileSystem,
  McpEndpointImpl,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  type PlatformServices,
  SystemClock,
} from '@acadus/core';
import { ConfiguredSettings, type ConfigurationAccess } from './ConfiguredSettings';
import { DiffContentProvider, VsCodeWindowPort, DIFF_SCHEME } from './VsCodeWindowPort';
import { maybeSlowed } from './DelayedFileSystem';
import { EditorDocuments } from './EditorDocuments';
import { EditorPrompts } from './EditorPrompts';
import { MementoStateStore } from './MementoStateStore';
import { SecretStorageStore } from './SecretStorageStore';
import { SwitchableWindowPort } from './SwitchableWindowPort';
import { TrustedProcessRunner } from './TrustedProcessRunner';
import { VsCodeEditorHost } from './VsCodeEditorHost';

/**
 * What the extension relies on from the editor for the process environment: the extension host's own
 * `process.env`. On macOS and Linux the editor resolves the login shell's variables once at startup when it
 * was not started from a terminal (`PATH` with Homebrew, `~/.local/bin`, `~/.cargo/bin` and the like), and
 * extension hosts inherit them. Remote hosts (SSH, WSL, containers) start from the remote login environment.
 * On Windows the environment is the one of the editor process. Acadus adds nothing and never starts a shell;
 * the tool lookups add `~/.local/bin` themselves (parity item XC-65).
 */
export function createEnvironment(): NodeEnvironment {
  return new NodeEnvironment({ env: process.env });
}

/** The parts of the platform that all workspace folders of a window share. */
export interface SharedPlatform {
  readonly log: vscode.LogOutputChannel;
  readonly environment: NodeEnvironment;
  readonly clock: SystemClock;
  readonly mcp: McpEndpointImpl;
  readonly diffs: DiffContentProvider;
  readonly window: SwitchableWindowPort;
  readonly prompts: EditorPrompts;
  readonly secrets: SecretStorageStore;
  readonly documents: EditorDocuments;
  readonly fs: FileSystem;
  readonly resources: DirectoryResources;
  readonly process: TrustedProcessRunner;
}

/** Build the seams that do not depend on a workspace folder. Cheap: nothing here reads a file or starts a process. */
export function createSharedPlatform(context: vscode.ExtensionContext): {
  platform: SharedPlatform;
  subscriptions: vscode.Disposable[];
} {
  const log = vscode.window.createOutputChannel('Acadus', { log: true });
  const diffs = new DiffContentProvider();
  const environment = createEnvironment();
  const fs = maybeSlowed(new NodeFileSystem(), process.env);
  const window = new SwitchableWindowPort(new VsCodeWindowPort(diffs, log));
  const platform: SharedPlatform = {
    log,
    environment,
    clock: new SystemClock(),
    mcp: new McpEndpointImpl(),
    diffs,
    window,
    prompts: new EditorPrompts(window, (command) => vscode.commands.executeCommand(command)),
    secrets: new SecretStorageStore(context.secrets),
    fs,
    documents: new EditorDocuments(new VsCodeEditorHost(), new FileDocuments(fs)),
    // The extension bundle ships the resources next to extension.js (esbuild copies them).
    resources: new DirectoryResources(path.join(context.extensionPath, 'dist', 'resources'), fs),
    process: new TrustedProcessRunner(
      new NodeProcessRunner(environment, log),
      () => vscode.workspace.isTrusted,
    ),
  };
  const subscriptions = [
    log,
    diffs,
    vscode.workspace.registerTextDocumentContentProvider(DIFF_SCHEME, diffs),
  ];
  return { platform, subscriptions };
}

/** Configuration access for one folder: reads and writes `acadus.*` through `workspace.getConfiguration`. */
export function configurationAccess(folder: vscode.WorkspaceFolder): ConfigurationAccess {
  const config = () => vscode.workspace.getConfiguration(undefined, folder.uri);
  return {
    inspect: (key) => config().inspect(key),
    update: (key, value, target) =>
      config().update(
        key,
        value,
        target === 'user'
          ? vscode.ConfigurationTarget.Global
          : vscode.ConfigurationTarget.WorkspaceFolder,
      ),
    onDidChange: (listener) =>
      vscode.workspace.onDidChangeConfiguration((event) =>
        listener((key) => event.affectsConfiguration(key, folder.uri)),
      ),
  };
}

export interface FolderPlatform {
  readonly services: PlatformServices;
  readonly events: EventBusImpl;
  readonly settings: ConfiguredSettings;
  readonly state: MementoStateStore;
}

/** Build the platform of one workspace folder: its settings, state and event bus on top of the shared seams. */
export function createFolderPlatform(
  shared: SharedPlatform,
  context: vscode.ExtensionContext,
  folder: vscode.WorkspaceFolder,
): FolderPlatform {
  const events = new EventBusImpl(shared.log);
  const settings = new ConfiguredSettings(configurationAccess(folder), (keys) =>
    events.emit('settingsChanged', { keys }),
  );
  const state = new MementoStateStore(
    context.workspaceState,
    context.globalState,
    folder.uri.toString(),
  );
  const services: PlatformServices = {
    fs: shared.fs,
    documents: shared.documents,
    process: shared.process,
    prompts: shared.prompts,
    secrets: shared.secrets,
    settings,
    state,
    events,
    log: shared.log,
    clock: shared.clock,
    env: shared.environment,
    mcp: shared.mcp,
    resources: shared.resources,
  };
  return { services, events, settings, state };
}

export type { AcadusWorkspace };
