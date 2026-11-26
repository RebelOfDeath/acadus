import { existsSync } from 'node:fs';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import {
  type Clock,
  type PlatformServices,
  type ServiceRegistration,
  type AcadusWorkspace,
} from '../../../src/contracts';
import {
  FileDocuments,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  SystemClock,
} from '../../../src/node';
import { createWorkspace, McpEndpointImpl } from '../../../src/runtime';
import {
  InMemoryResources,
  InMemorySecrets,
  InMemorySettings,
  InMemoryStateStore,
  RecordingEventBus,
  RecordingLogger,
  ScriptedPrompts,
  createTempProject,
  type TempProject,
} from '../../../src/testing';
import { FakeAcadusExp } from './FakeAcadusExp';

/** The platform of a test workspace on a real temporary folder, with doubles for everything that talks to a person. */
export interface ExpPlatform extends PlatformServices {
  readonly fs: NodeFileSystem;
  readonly process: NodeProcessRunner;
  readonly prompts: ScriptedPrompts;
  readonly settings: InMemorySettings;
  readonly state: InMemoryStateStore;
  readonly events: RecordingEventBus;
  readonly log: RecordingLogger;
}

export interface ExpHarness {
  readonly workspace: AcadusWorkspace;
  readonly platform: ExpPlatform;
  readonly project: TempProject;
  readonly fake: FakeAcadusExp;
  /** A folder that stands for the user's home: `~/.local/bin` is looked at in it. */
  readonly home: string;
  /** Absolute path of `.acadus/runs`. */
  readonly runsDir: string;
  write(rel: string, text: string): Promise<void>;
  dispose(): Promise<void>;
}

export interface ExpHarnessOptions {
  registrations: readonly ServiceRegistration[];
  /** The clock; default the system clock. */
  clock?: Clock;
  /** Point the executable setting at the fake (default true). */
  useFake?: boolean;
  /** Extra environment variables for the child processes. */
  env?: Record<string, string | undefined>;
  /** Initial workspace setting values. */
  workspaceSettings?: Record<string, unknown>;
  /** Prefix of the project folder name, for paths with spaces and non-ASCII letters. */
  hostileName?: boolean;
}

/**
 * The test machine's PATH without any folder that holds an `acadus-exp`, so a real installation cannot be found by
 * accident (the tests that want one on PATH add a folder of their own).
 */
export function pathWithoutAcadusExp(): string {
  const dirs = (process.env['PATH'] ?? '').split(path.delimiter).filter((dir) => dir.length > 0);
  return dirs
    .filter(
      (dir) =>
        !existsSync(path.join(dir, 'acadus-exp')) && !existsSync(path.join(dir, 'acadus-exp.exe')),
    )
    .join(path.delimiter);
}

/** A workspace on a real temporary project with the scripted acadus-exp as the configured executable. */
export async function createExpHarness(options: ExpHarnessOptions): Promise<ExpHarness> {
  const project = await createTempProject(undefined, { hostileName: options.hostileName });
  const home = await createTempProject();
  const fake = await FakeAcadusExp.create();
  const env = new NodeEnvironment({
    homeDir: home.dir,
    env: { ...process.env, PATH: pathWithoutAcadusExp(), ...options.env },
  });
  const fs = new NodeFileSystem();
  const log = new RecordingLogger();
  const initial: Record<string, unknown> = { ...options.workspaceSettings };
  if (options.useFake !== false) initial['acadus.runner.acadusExpExecutable'] = fake.executable;
  const platform: ExpPlatform = {
    fs,
    documents: new FileDocuments(fs),
    process: new NodeProcessRunner(env, log),
    prompts: new ScriptedPrompts().lenient(),
    secrets: new InMemorySecrets(),
    settings: new InMemorySettings({ workspace: initial }),
    state: new InMemoryStateStore(),
    events: new RecordingEventBus(log),
    log,
    clock: options.clock ?? new SystemClock(),
    env,
    mcp: new McpEndpointImpl(),
    resources: new InMemoryResources(),
  };
  await mkdir(path.join(project.dir, '.acadus'), { recursive: true });
  const workspace = createWorkspace({
    root: project.dir,
    platform,
    registrations: options.registrations,
  });
  return {
    workspace,
    platform,
    project,
    fake,
    home: home.dir,
    runsDir: path.join(project.dir, '.acadus', 'runs'),
    async write(rel, text) {
      const file = path.join(project.dir, ...rel.split('/'));
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, text);
    },
    async dispose() {
      workspace.dispose();
      await fake.cleanUp();
      await project.dispose();
      await home.dispose();
    },
  };
}
