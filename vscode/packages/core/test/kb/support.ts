import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, vi } from 'vitest';
import {
  type AcadusWorkspace,
  FileDocuments,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  type ServiceRegistration,
  SystemClock,
} from '../../src';
import {
  FakeAcadusKb,
  type FakeAcadusKbOptions,
  type InMemoryResources,
  sourceResources,
  HOSTILE_DIR_PREFIX,
  InMemorySecrets,
  InMemorySettings,
  InMemoryStateStore,
  type ScriptedPrompts,
  type TestPlatform,
  createTestWorkspace,
} from '../../src/testing';
import {
  type KbServerClient,
  type KnowledgeBaseService,
  KnowledgeBaseServiceKey,
  registerKbServices,
} from '../../src/kb';
import { registerConfigServices } from '../../src/config';
import { registerIdeationServices } from '../../src/ideation';
import { registerTrajectoryServices } from '../../src/trajectory';
import type { SettingValues } from '../../src/testing';

// Tests here start real child processes (Node scripts, git, acadus-kb), which a busy machine runs slowly.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

/** Folders made by a test, removed after it. */
const made: string[] = [];

afterEach(async () => {
  const all = made.splice(0);
  await Promise.all(
    all.map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })),
  );
});

export async function tempDir(prefix: string): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
  made.push(dir);
  return dir;
}

export interface KbTestWorkspace {
  workspace: AcadusWorkspace;
  platform: TestPlatform;
  /** The project folder. */
  root: string;
  /** A temporary home, so `~/.acadus/acadus.conf` of the person running the tests is never read. */
  home: string;
  toolDir: string;
  fake: FakeAcadusKb;
  settings: InMemorySettings;
  prompts: ScriptedPrompts;
  kb: KnowledgeBaseService;
}

export interface KbTestOptions {
  fake?: FakeAcadusKbOptions;
  /** Settings of the user layer, besides the fake's executable path. */
  settings?: SettingValues;
  /** Settings of the workspace layer. */
  workspaceSettings?: SettingValues;
  files?: Record<string, string>;
  /** Run this `acadus-kb` instead of the fake (integration tests against the real CLI). */
  executable?: string;
  /** The environment of child processes, instead of the one of this process. */
  env?: Readonly<Record<string, string | undefined>>;
  /** The project folder, made when it does not exist. Default: a new temporary folder. */
  root?: string;
  /** The home folder of the test; made when not given. */
  home?: string;
  /** A project folder whose name has spaces, non-ASCII letters and an astral character. */
  hostile?: boolean;
  /** Replace the `/api/me` client of the service. */
  serverClient?: Pick<KbServerClient, 'me'>;
  registrations?: readonly ServiceRegistration[];
}

/**
 * A workspace over a real temporary folder, real files and real child processes, with a {@link FakeAcadusKb}
 * as `acadus-kb`. Settings, state, secrets and prompts are the in-memory doubles.
 */
export async function kbWorkspace(options: KbTestOptions = {}): Promise<KbTestWorkspace> {
  const root =
    options.root ?? (await tempDir(options.hostile ? HOSTILE_DIR_PREFIX : 'acadus-kb-project-'));
  await mkdir(root, { recursive: true });
  const home = options.home ?? (await tempDir('acadus-kb-home-'));
  const toolDir = await tempDir('acadus-kb-tool-');
  const fake = await FakeAcadusKb.create(toolDir, options.fake);
  for (const [rel, text] of Object.entries(options.files ?? {})) {
    const file = path.join(root, rel);
    await mkdir(path.dirname(file), { recursive: true });
    await new NodeFileSystem().writeFile(file, text);
  }
  const env = new NodeEnvironment({ homeDir: home, ...(options.env ? { env: options.env } : {}) });
  const fs = new NodeFileSystem();
  const settings = new InMemorySettings({
    user: {
      'acadus.knowledgeBase.executablePath': options.executable ?? fake.executable,
      ...options.settings,
    },
    ...(options.workspaceSettings ? { workspace: options.workspaceSettings } : {}),
  });
  const { workspace, platform } = createTestWorkspace({
    root,
    env: { homeDir: home },
    platform: {
      fs,
      documents: new FileDocuments(fs),
      process: new NodeProcessRunner(env),
      resources: sourceResources() as unknown as InMemoryResources,
      // Real time: the web server's readiness check polls with the clock of the workspace.
      clock: new SystemClock(),
      env,
      settings,
      secrets: new InMemorySecrets(),
      state: new InMemoryStateStore(),
    },
    registrations: options.registrations ?? [
      registerConfigServices,
      registerKbServices,
      registerTrajectoryServices,
      registerIdeationServices,
    ],
  });
  return {
    workspace,
    platform,
    root,
    home,
    toolDir,
    fake,
    settings,
    prompts: platform.prompts,
    kb: workspace.get(KnowledgeBaseServiceKey),
  };
}

/** The in-memory settings of a test workspace written through the typed API. */
export async function setSetting(
  t: KbTestWorkspace,
  key: Parameters<InMemorySettings['update']>[0],
  value: unknown,
): Promise<void> {
  await t.settings.update(key, value as never, 'workspace');
}
