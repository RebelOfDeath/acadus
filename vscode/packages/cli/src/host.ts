import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Writable } from 'node:stream';
import {
  type AcadusWorkspace,
  createAgentRegistration,
  createWorkspace,
  DirectoryResources,
  EventBusImpl,
  FileDocuments,
  McpEndpointImpl,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  type Logger,
  type PlatformServices,
  registerAiServices,
  registerConfigServices,
  registerExecServices,
  registerExpServices,
  registerGitServices,
  registerGraphServices,
  registerGroundingServices,
  registerIdeationServices,
  registerImplementationServices,
  registerKbServices,
  registerLatexServices,
  registerManifestServices,
  registerMigrationServices,
  registerOpsServices,
  registerOverleafServices,
  registerPropagationServices,
  registerPythonServices,
  registerRecordServices,
  registerReferencesServices,
  registerRunFormatServices,
  registerScaffoldServices,
  registerSetupServices,
  registerSkillServices,
  registerStalenessServices,
  registerSlidesServices,
  registerTikzServices,
  registerTrajectoryServices,
  resolveWorkspace,
  type ServiceKey,
  rebuildGraph,
  MANIFEST_PATH,
  type ServiceRegistration,
  ManifestReaderKey,
  SystemClock,
  type SettingKey,
  type SettingValue,
  TikzEngineKey,
  tikzEngineAt,
  type TikzEngineLoader,
  ToolError,
  type WorkspaceResolver,
} from '@acadus/core';
import { CliPrompts, type CliPromptsOptions } from './platform/CliPrompts';
import { LayeredSettings, SETTINGS_FILE } from './platform/LayeredSettings';
import { FileSecretStore, FileStateStore } from './platform/stores';
import { parseLogLevel, StreamLogger } from './platform/StreamLogger';
import { defaultRunner } from './runner';
import { findTikzEngine, type TikzEngineState } from './tikzEngine';

/** Where core finds the templates, prompts, LaTeX style files and the Python parser: next to the bundle, or in core when run from source. */
export function resourcesDir(): string {
  const here = import.meta.dirname;
  const candidates = [
    path.join(here, 'resources'),
    path.join(here, '..', 'dist', 'resources'),
    path.join(here, '..', '..', 'core', 'resources'),
    path.join(here, '..', '..', '..', 'core', 'resources'),
  ];
  const found = candidates.find((dir) => existsSync(path.join(dir, 'reference.conf')));
  if (!found) throw new Error(`The Acadus resource folder was not found next to ${here}.`);
  return found;
}

/** The diagram engine, when this CLI has one (see `tikzEngine.ts`). */
export function tikzEngine(): TikzEngineState {
  return findTikzEngine(import.meta.dirname);
}

function tikzEngineLoader(): TikzEngineLoader {
  const engine = tikzEngine();
  return engine.available
    ? tikzEngineAt(engine.file)
    : { load: () => Promise.reject(new ToolError(engine.reason)) };
}

/** A registration without some of its keys (the implementation area has a stand-in manifest reader). */
function withoutKeys(
  registration: ServiceRegistration,
  skipped: readonly ServiceKey<unknown>[],
): ServiceRegistration {
  return (registry) =>
    registration({
      register: (key, factory) => {
        if (!skipped.some((s) => s.id === key.id)) registry.register(key, factory);
      },
    });
}

/**
 * The service registrations of the core areas, the list the VS Code extension uses without what needs the
 * editor: the Python extension's interpreter choice (the virtual environment of the project is used), the
 * compile observer of the Problems panel and the tab opener for knowledge base pages.
 */
export const CLI_REGISTRATIONS: readonly ServiceRegistration[] = [
  registerConfigServices,
  createAgentRegistration(),
  registerAiServices,
  registerRunFormatServices,
  registerRecordServices,
  registerGitServices,
  registerManifestServices,
  registerGraphServices,
  registerStalenessServices,
  registerPythonServices,
  registerLatexServices,
  registerPropagationServices,
  registerGroundingServices,
  registerTikzServices,
  registerSlidesServices,
  registerReferencesServices,
  registerOverleafServices,
  registerScaffoldServices,
  registerSetupServices,
  registerMigrationServices,
  registerSkillServices,
  withoutKeys(registerImplementationServices, [ManifestReaderKey]),
  registerKbServices,
  registerTrajectoryServices,
  registerIdeationServices,
  registerExecServices,
  registerExpServices,
  registerOpsServices,
  (registry) => registry.register(TikzEngineKey, tikzEngineLoader),
];

export interface CliHostOptions {
  /** The project folder tools act on when a call names none. */
  projectDir: string;
  /** Stream for messages, progress and logs. Default: stderr. */
  output?: Writable;
  /** Environment variables. Default: `process.env`. */
  env?: Readonly<Record<string, string | undefined>>;
  /** The user's home folder. Default: the operating system's. */
  homeDir?: string;
  /** Whether a person can be asked questions on the terminal. */
  interactive?: boolean;
  assumeYes?: boolean;
  showProgress?: boolean;
  /** Defaults of the running mode for some settings. */
  modeDefaults?: Partial<{ [K in SettingKey]: SettingValue<K> }>;
  /** Cancellation of long work. */
  prompts?: Pick<CliPromptsOptions, 'token'>;
  logLevel?: 'trace' | 'debug' | 'info' | 'warn' | 'error';
}

/** Whether `dir` holds an Acadus project (`.acadus/`). */
function hasAcadusDir(dir: string): boolean {
  return existsSync(path.join(dir, '.acadus'));
}

/** The folder of the nearest Acadus project at or above `start`, else `start` itself. */
export function findProjectRoot(start: string): string {
  let current = path.resolve(start);
  for (;;) {
    if (hasAcadusDir(current)) return current;
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(start);
    current = parent;
  }
}

/**
 * What the commands and the MCP server share: one {@link AcadusWorkspace} per project folder, made on demand
 * from the platform of a terminal (files, processes, settings in files and environment variables).
 */
export class CliHost {
  readonly log: Logger;
  readonly environment: NodeEnvironment;
  readonly resolver: WorkspaceResolver;
  private readonly workspaces = new Map<string, AcadusWorkspace>();
  private readonly fs = new NodeFileSystem();
  private readonly resources = new DirectoryResources(resourcesDir(), this.fs);
  private readonly clock = new SystemClock();
  private readonly mcp = new McpEndpointImpl();
  /** acadus-exp when it is installed, else the built-in runner: the default of `acadus.runner.default`. */
  private readonly runnerDefault: 'acadus-exp' | 'built-in';
  /** Another way to put a question to a person, set by the MCP server (elicitation). */
  ask: ((title: string, message: string) => Promise<boolean>) | undefined;

  constructor(private readonly options: CliHostOptions) {
    const output = options.output ?? process.stderr;
    this.log = new StreamLogger(
      output,
      options.logLevel ?? parseLogLevel((options.env ?? process.env)['ACADUS_LOG_LEVEL'], 'warn'),
    );
    this.environment = new NodeEnvironment({
      env: options.env ?? process.env,
      ...(options.homeDir === undefined ? {} : { homeDir: options.homeDir }),
    });
    const exe = (options.env ?? process.env)['ACADUS_RUNNER_ACADUS_EXP_EXECUTABLE'] ?? '';
    this.runnerDefault = defaultRunner(this.environment.env, this.environment.homeDir, exe);
    this.resolver = {
      list: () => [...this.workspaces.values()].filter((w) => !w.isDisposed),
      resolve: (projectPath) => this.resolve(projectPath),
    };
  }

  get homeDir(): string {
    return this.environment.homeDir;
  }

  /** The workspace of the default project folder. */
  defaultWorkspace(): AcadusWorkspace {
    return this.workspaceFor(this.options.projectDir);
  }

  /** The workspace a call acts on: the project that holds `projectPath`, else the default project. */
  resolve(projectPath?: string): AcadusWorkspace {
    if (projectPath === undefined || projectPath.trim() === '') return this.defaultWorkspace();
    const given = projectPath.trim();
    if (!path.isAbsolute(given)) {
      // Reuse the shared message for a relative path.
      return resolveWorkspace([this.defaultWorkspace()], { projectPath: given });
    }
    return this.workspaceFor(findProjectRoot(given));
  }

  workspaceFor(root: string): AcadusWorkspace {
    const key = path.resolve(root);
    const known = this.workspaces.get(key);
    if (known && !known.isDisposed) return known;
    const workspace = createWorkspace({
      root: key,
      platform: this.platformFor(key),
      registrations: CLI_REGISTRATIONS,
    });
    this.workspaces.set(key, workspace);
    return workspace;
  }

  private platformFor(root: string): PlatformServices {
    const { options } = this;
    const env = this.environment.env;
    const userDir = path.join(this.environment.homeDir, '.acadus');
    const prompts = new CliPrompts({
      output: options.output ?? process.stderr,
      interactive: options.interactive ?? false,
      ...(options.assumeYes === undefined ? {} : { assumeYes: options.assumeYes }),
      ...(options.showProgress === undefined ? {} : { progress: options.showProgress }),
      ...(options.prompts?.token === undefined ? {} : { token: options.prompts.token }),
      ask: (question) => this.ask?.(question.title, question.message),
    });
    return {
      fs: this.fs,
      documents: new FileDocuments(this.fs),
      process: new NodeProcessRunner(this.environment, this.log),
      prompts,
      secrets: new FileSecretStore(path.join(userDir, 'secrets.json')),
      settings: new LayeredSettings({
        userFile: path.join(userDir, SETTINGS_FILE),
        projectFile: path.join(root, '.acadus', SETTINGS_FILE),
        env,
        modeDefaults: { 'acadus.runner.default': this.runnerDefault, ...options.modeDefaults },
      }),
      state: new FileStateStore(path.join(userDir, 'cli-state.json'), root),
      events: new EventBusImpl(this.log),
      log: this.log,
      clock: this.clock,
      env: this.environment,
      mcp: this.mcp,
      resources: this.resources,
    };
  }

  dispose(): void {
    for (const workspace of this.workspaces.values()) {
      try {
        workspace.dispose();
      } catch (error) {
        this.log.error(error instanceof Error ? error : String(error));
      }
    }
    this.workspaces.clear();
  }
}

/**
 * Bring the provenance graph and the staleness of a project up to date with the files on disk. The IDEs do
 * this at startup and on every file change; a command or a tool call has no watcher, so it does it first.
 * A project without a manifest has nothing to build, and a manifest that cannot be read is left for the
 * tools to report.
 */
export async function prepareWorkspace(workspace: AcadusWorkspace): Promise<void> {
  if ((await workspace.platform.fs.stat(workspace.resolve(MANIFEST_PATH)))?.type !== 'file') return;
  try {
    await rebuildGraph(workspace);
  } catch (error) {
    workspace.platform.log.warn(
      `The provenance graph could not be built: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
