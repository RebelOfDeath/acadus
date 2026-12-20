import type { AgentEngine } from '../contracts/agents';
import type { AcadusWorkspace } from '../contracts/workspace';
import { AcadusConfigKey } from '../config';
import { AgentEngineRegistryKey, AgentServiceKey } from '../contracts/agents';
import type { Operation } from '../contracts/progress';
import { createAgentRegistration } from '../agents/register';
import { CompletableAgentHandle } from '../agents/CompletableAgentHandle';
import type { AgentCapability, AgentJob, AgentResult, EngineStatus } from '../model/agents';
import { registerConfigServices } from '../config/register';
import { createTestWorkspace, type TestWorkspaceOptions } from './createTestWorkspace';
import { type InMemoryResources, sourceResources } from './InMemoryResources';

/** What a scripted engine received. */
export interface FakeSubmission {
  job: AgentJob;
  resolvedModel: string | null;
}

/** Decides what a submitted job does. It may emit events and must complete the handle (or never, to hang). */
export type FakeEngineBehavior = (job: AgentJob, handle: CompletableAgentHandle) => void;

/**
 * An {@link AgentEngine} whose behaviour a test scripts. Register it with
 * `workspace.get(AgentEngineRegistryKey).register(fake)`, or build the whole setup with
 * {@link createAgentTestWorkspace}. Ported from `FakeAgentEngine` in the plugin's `AgentTestCase`.
 *
 * By default a job answers "ok" at once. `hang()` makes it wait for a cancel, `reply(text)` answers with
 * `text`, `fail(message)` fails. A cancel completes the job as failed with the error `stopped`, the way
 * a real engine's cancel hook ends its process.
 */
export class FakeAgentEngine implements AgentEngine {
  /** Tells the agent service this engine never reaches a model, so ACADUS_FORBID_REAL_ENGINES lets it run. */
  readonly isFake = true;
  readonly submitted: FakeSubmission[] = [];
  /** Every `check` call: the executable override it received. */
  readonly checks: (string | null | undefined)[] = [];
  /** Set once a cancel hook ran. */
  cancelled = false;
  /** How many times a cancel hook ran. */
  cancelCount = 0;
  status: EngineStatus = { available: true, version: 'fake 1.0', detail: 'fake 1.0' };
  /** Decides what a submitted job does. The default answers "ok" at once. */
  behavior: FakeEngineBehavior = (_job, handle) => {
    handle.complete({ status: 'succeeded', text: 'ok' });
  };

  constructor(
    readonly id = 'fake',
    readonly capabilities: ReadonlySet<AgentCapability> = new Set<AgentCapability>([
      'completion',
      'agentic',
      'mcp',
      'claude_code_skills',
    ]),
  ) {}

  check(executable?: string | null, _operation?: Operation): Promise<EngineStatus> {
    this.checks.push(executable);
    return Promise.resolve(this.status);
  }

  submit(job: AgentJob, resolvedModel: string | null, _workspace?: AcadusWorkspace | null) {
    this.submitted.push({ job, resolvedModel });
    const handle = new CompletableAgentHandle(job.id ?? 'fake-job');
    handle.onCancel(() => {
      this.cancelled = true;
      this.cancelCount += 1;
      handle.complete({ status: 'failed', text: '', error: 'stopped' });
    });
    this.behavior(job, handle);
    return handle;
  }

  /** The last job submitted. */
  get lastJob(): AgentJob | undefined {
    return this.submitted[this.submitted.length - 1]?.job;
  }

  /** Never ends by itself; only a cancel ends it. */
  hang(): void {
    this.behavior = () => undefined;
  }

  reply(text: string): void {
    this.behavior = (_job, handle) => handle.complete({ status: 'succeeded', text });
  }

  fail(error: string, extra: Partial<AgentResult> = {}): void {
    this.behavior = (_job, handle) =>
      handle.complete({ status: 'failed', text: '', error, ...extra });
  }
}

export interface AgentTestWorkspaceOptions extends TestWorkspaceOptions {
  /**
   * The engine every role uses unless it names another, written as `acadus.agents.default-engine` into
   * `~/.acadus/acadus.conf` of the test machine (the `acadus.agents.defaultEngine` setting only accepts
   * the shipped engines). Default `fake`; `null` writes nothing.
   */
  defaultEngine?: string | null;
}

/**
 * A test workspace with the agent and configuration services registered and a {@link FakeAgentEngine} named
 * `fake` as the only engine, and the default engine of every role, as the plugin's `AgentTestCase` sets it
 * up. The rewrite backend is `none` (the setting default is `claude-cli`, so the helper sets it), which
 * keeps every test away from a real engine. Job records go to `<root>/.acadus/agent-jobs`.
 */
export function createAgentTestWorkspace(options: AgentTestWorkspaceOptions = {}) {
  const fake = new FakeAgentEngine();
  const { workspace, platform } = createTestWorkspace({
    ...options,
    // the layered configuration reads the bundled reference.conf
    platform: { resources: sourceResources() as unknown as InMemoryResources, ...options.platform },
    registrations: [
      registerConfigServices,
      createAgentRegistration({ engines: () => [fake] }),
      ...(options.registrations ?? []),
    ],
  });
  const defaultEngine = options.defaultEngine === undefined ? 'fake' : options.defaultEngine;
  if (defaultEngine !== null) {
    platform.fs.setFile(
      `${platform.env.homeDir}/.acadus/acadus.conf`,
      `acadus.agents.default-engine = "${defaultEngine}"\n`,
    );
  }
  void platform.settings.update('acadus.ai.backend', 'none', 'user');
  return {
    workspace,
    platform,
    fake,
    agents: workspace.get(AgentServiceKey),
    config: workspace.get(AcadusConfigKey),
    registry: workspace.get(AgentEngineRegistryKey),
  };
}
