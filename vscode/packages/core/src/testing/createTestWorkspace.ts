import {
  type AcadusWorkspace,
  type Environment,
  type PlatformServices,
  type ServiceRegistration,
} from '../contracts';
import { NodeEnvironment, type NodeEnvironmentOverrides } from '../node/NodeEnvironment';
import { createWorkspace } from '../runtime/createWorkspace';
import { McpEndpointImpl } from '../runtime/McpEndpointImpl';
import { FakeProcessRunner } from './FakeProcessRunner';
import { InMemoryDocuments } from './InMemoryDocuments';
import { InMemoryFileSystem } from './InMemoryFileSystem';
import { InMemoryResources } from './InMemoryResources';
import { InMemorySecrets, InMemorySettings, InMemoryStateStore } from './InMemoryStores';
import { ManualClock } from './ManualClock';
import { RecordingEventBus } from './RecordingEventBus';
import { RecordingLogger } from './RecordingLogger';
import { ScriptedPrompts } from './ScriptedPrompts';

/** The platform seams as test doubles, typed so tests reach the recording and scripting methods. */
export interface TestPlatform extends PlatformServices {
  readonly fs: InMemoryFileSystem;
  readonly documents: InMemoryDocuments;
  readonly process: FakeProcessRunner;
  readonly prompts: ScriptedPrompts;
  readonly secrets: InMemorySecrets;
  readonly settings: InMemorySettings;
  readonly state: InMemoryStateStore;
  readonly events: RecordingEventBus;
  readonly log: RecordingLogger;
  readonly clock: ManualClock;
  /** Settable: `mcp.set({ url, token })` starts "the server". Not running by default. */
  readonly mcp: McpEndpointImpl;
  /** Empty by default; pass `platform: { resources: sourceResources() }` for the real bundled files. */
  readonly resources: InMemoryResources;
}

/** An {@link Environment} that looks like a Linux machine with a fixed home, so tests do not depend on the host. */
export function fakeEnvironment(overrides: NodeEnvironmentOverrides = {}): Environment {
  return new NodeEnvironment({
    platform: 'linux',
    arch: 'x64',
    homeDir: '/home/tester',
    tempDir: '/tmp',
    hostname: 'test-host',
    env: { PATH: '/usr/local/bin:/usr/bin:/bin' },
    ...overrides,
  });
}

export interface TestWorkspaceOptions {
  /** Project root inside the in-memory file system. Default `/project`. */
  root?: string;
  /** Files created in the in-memory file system before the test. Keys are absolute paths. */
  files?: Record<string, string | Uint8Array>;
  /** Replace some seams, for example with `NodeFileSystem` to work on a real temporary folder. */
  platform?: Partial<PlatformServices>;
  registrations?: readonly ServiceRegistration[];
  env?: NodeEnvironmentOverrides;
}

/** A workspace wired to test doubles. Returns it together with the typed doubles. */
export function createTestWorkspace(options: TestWorkspaceOptions = {}): {
  workspace: AcadusWorkspace;
  platform: TestPlatform;
} {
  const root = options.root ?? '/project';
  const fs = new InMemoryFileSystem(options.files);
  fs.setFile(`${root}/.keep`, '');
  const log = new RecordingLogger();
  const platform: TestPlatform = {
    fs,
    documents: new InMemoryDocuments(fs),
    process: new FakeProcessRunner(),
    prompts: new ScriptedPrompts(),
    secrets: new InMemorySecrets(),
    settings: new InMemorySettings(),
    state: new InMemoryStateStore(),
    events: new RecordingEventBus(log),
    log,
    clock: new ManualClock(),
    env: fakeEnvironment(options.env),
    mcp: new McpEndpointImpl(),
    resources: new InMemoryResources(),
    ...options.platform,
  } as TestPlatform;
  const workspace = createWorkspace({
    root,
    platform,
    registrations: options.registrations,
  });
  return { workspace, platform };
}
