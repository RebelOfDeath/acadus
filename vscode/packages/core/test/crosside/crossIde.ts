import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  createAgentRegistration,
  InterpreterLocatorKey,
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
  ManifestReaderKey,
  type AcadusWorkspace,
  type ServiceKey,
  type ServiceRegistration,
} from '../../src';
import {
  FileDocuments,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  SystemClock,
} from '../../src/node';
import { createTestWorkspace, sourceResources, type TestPlatform } from '../../src/testing';

export const run = promisify(execFile);

/** The environment variable that names the project the PyCharm plugin regenerated (`scripts/crosside`). */
export const PROJECT_ENV = 'ACADUS_CROSSIDE_PROJECT';

/** The prepared project, or `undefined` when the variable is unset or the folder holds no manifest. */
export function preparedProject(): string | undefined {
  const dir = process.env[PROJECT_ENV];
  return dir !== undefined && dir !== '' && existsSync(path.join(dir, '.acadus', 'manifest.yaml'))
    ? path.resolve(dir)
    : undefined;
}

/** What the Kotlin run wrote next to the project (`kotlin-prepare-report.json`). */
export interface KotlinReport {
  interpreter: string;
  producers: {
    id: string;
    environmentIdentity: string;
    inputsHashNow: string;
    recordedInputsHash: string;
    fingerprintVersion: number;
    producedAtCommit: string | null;
  }[];
  artifacts: {
    id: string;
    producer: string;
    kind: string;
    staleReason: string;
    outputHash: string;
    recordedOutputHash: string | null;
    formattedValue?: string | null;
  }[];
  bindings: { artifactId: string; path: string; kind: string; renderedText: string | null }[];
  runs: {
    file: string;
    readable: boolean;
    producerId?: string;
    state?: string;
    runner?: string;
    reencodesIdentically?: boolean;
  }[];
  valuesFile: string | null;
}

export async function kotlinReport(projectDir: string): Promise<KotlinReport> {
  return JSON.parse(
    await readFile(path.join(path.dirname(projectDir), 'kotlin-prepare-report.json'), 'utf8'),
  ) as KotlinReport;
}

/**
 * The service registrations of the extension (`packages/extension/src/shell/registrations.ts`), by name and in
 * its order, minus the two entries that need the editor: the compile observer and the Python extension's
 * interpreter locator. A test below reads that file and checks that this list still names every registration
 * it has.
 */
export const REGISTRATIONS: readonly (readonly [string, ServiceRegistration])[] = [
  ['registerConfigServices', registerConfigServices],
  ['createAgentRegistration', createAgentRegistration()],
  ['registerAiServices', registerAiServices],
  ['registerRunFormatServices', registerRunFormatServices],
  ['registerRecordServices', registerRecordServices],
  ['registerGitServices', registerGitServices],
  ['registerManifestServices', registerManifestServices],
  ['registerGraphServices', registerGraphServices],
  ['registerStalenessServices', registerStalenessServices],
  ['registerPythonServices', registerPythonServices],
  ['registerLatexServices', registerLatexServices],
  ['registerPropagationServices', registerPropagationServices],
  ['registerGroundingServices', registerGroundingServices],
  ['registerReferencesServices', registerReferencesServices],
  ['registerOverleafServices', registerOverleafServices],
  ['registerScaffoldServices', registerScaffoldServices],
  ['registerSetupServices', registerSetupServices],
  ['registerMigrationServices', registerMigrationServices],
  ['registerSkillServices', registerSkillServices],
  [
    'registerImplementationServices',
    withoutKeys(registerImplementationServices, [ManifestReaderKey]),
  ],
  ['registerKbServices', registerKbServices],
  ['registerTrajectoryServices', registerTrajectoryServices],
  ['registerIdeationServices', registerIdeationServices],
  ['registerExecServices', registerExecServices],
  ['registerExpServices', registerExpServices],
  ['registerOpsServices', registerOpsServices],
  ['registerTikzServices', registerTikzServices],
  ['registerSlidesServices', registerSlidesServices],
];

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

export interface OpenedProject {
  workspace: AcadusWorkspace;
  platform: TestPlatform;
  dir: string;
}

/**
 * A workspace over `dir` as the extension builds one: real file system, documents, processes and clock; the
 * settings and state stores are in memory (the editor's own are not available here). `interpreter` plays the
 * Python extension's selection for the folder; without it the default locator (a `.venv` in the project) is
 * used, as in a window where nobody chose an interpreter.
 */
export function openProject(
  dir: string,
  options: { interpreter?: string; home: string },
): OpenedProject {
  const fs = new NodeFileSystem();
  const env = new NodeEnvironment({ homeDir: options.home });
  const registrations: ServiceRegistration[] = REGISTRATIONS.map(
    ([, registration]) => registration,
  );
  if (options.interpreter !== undefined) {
    const interpreter = options.interpreter;
    registrations.push((registry) =>
      registry.register(InterpreterLocatorKey, () => ({
        locate: () => Promise.resolve(interpreter),
      })),
    );
  }
  const { workspace, platform } = createTestWorkspace({
    root: dir,
    platform: {
      fs,
      documents: new FileDocuments(fs),
      process: new NodeProcessRunner(env),
      env,
      clock: new SystemClock(),
      resources: sourceResources(),
    },
    registrations,
  });
  return { workspace, platform, dir };
}

/** Copy a project folder (and its `.git` and `.idea`) with the file times kept. */
export async function copyProject(from: string, to: string): Promise<void> {
  await cp(from, to, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
}

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'crosside',
      GIT_AUTHOR_EMAIL: 'c@x',
      GIT_COMMITTER_NAME: 'crosside',
      GIT_COMMITTER_EMAIL: 'c@x',
    },
  });
  return stdout.trim();
}
