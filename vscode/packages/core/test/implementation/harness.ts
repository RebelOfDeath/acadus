import { mkdir, writeFile } from 'node:fs/promises';
import { vi } from 'vitest';
import path from 'node:path';
import {
  type AcadusWorkspace,
  type AgentJob,
  type AgentResult,
  type JsonObject,
  type Plan,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  SystemClock,
} from '../../src';
import {
  GitWork,
  type ImplementationKb,
  ImplementationKbKey,
  type ImplementationOps,
  ImplementationOpsKey,
  type ImplementationService,
  ImplementationServiceKey,
  type FeedbackService,
  FeedbackServiceKey,
  type KbCliResult,
  type PlanService,
  PlanServiceKey,
  type SmokeResult,
  registerImplementationServices,
  renderPlan,
} from '../../src/implementation';
import { registerExecServices } from '../../src/exec';
import { registerExpServices } from '../../src/exp';
import { registerManifestServices } from '../../src/manifest';
import {
  createAgentTestWorkspace,
  type FakeAgentEngine,
  type TestPlatform,
  sourceResources,
} from '../../src/testing';
import type { TempProjects } from '../../src/testing';

// Tests here run real git and real files, and the whole suite runs in parallel: allow for a loaded machine.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

export const IDEA_ID = 'idea-trust-probe-l5hip2';
export const KB_ID = 'kb-3vw0f207sqhmnf7wbj3bk3fda8';
export const PLAN_ID = 'plan-trust-probe-m4n8r1';
export const FULL_COMMIT = /^[0-9a-f]{40}$/;

export const SUMMARY_JSON = JSON.stringify({
  summary: 'Built the probe producer',
  deviations: ['Used a smaller sample'],
  assumptions_changed: ['Latency matters less than expected'],
  hard: ['The CSV has no header row'],
  revised_statement: '',
});

export const VALID_MANIFEST = [
  'version: 1',
  'producers:',
  '  - id: existing',
  '    script: scripts/existing.py',
  '    artifacts:',
  '      - {id: e, kind: value, path: out/e.json, selector: "$.e"}',
  '',
].join('\n');

export function manifestWithProbe(tests = true): string {
  let text = VALID_MANIFEST;
  text +=
    '  - id: probe\n    script: scripts/probe.py\n    artifacts:\n      - {id: m, kind: value, path: out/m.json, selector: "$.m"}\n';
  if (tests) text += `    tests:\n      - idea: ${IDEA_ID}\n        version: 2\n`;
  return text;
}

export type AgentBehavior = (job: AgentJob) => AgentResult | Promise<AgentResult>;

/**
 * Scripts the agent layer's {@link FakeAgentEngine} with results instead of handles. The real `AgentService`
 * sits in front of it, so engine choice, capability checks, schema checks of the reply and job records are the
 * real ones. A behaviour that throws completes the job as failed and keeps the error in `errors`.
 */
export class AgentScript {
  readonly errors: unknown[] = [];

  constructor(
    readonly engine: FakeAgentEngine,
    private readonly platform: TestPlatform,
  ) {}

  /** Every job the engine received, oldest first. */
  get submitted(): AgentJob[] {
    return this.engine.submitted.map((entry) => entry.job);
  }

  set behavior(behavior: AgentBehavior) {
    this.engine.behavior = (job, handle) => {
      Promise.resolve()
        .then(() => behavior(job))
        .then(
          (result) => handle.complete(result),
          (error: unknown) => {
            this.errors.push(error);
            handle.complete({ status: 'failed', text: '', error: String(error) });
          },
        );
    };
  }

  /** Answers every job with `text`. */
  reply(text: string): void {
    this.engine.reply(text);
  }

  /** The engine and model the role uses, written to the roles setting. */
  async setRow(role: string, engine: string, model = ''): Promise<void> {
    const rows = this.platform.settings.get('acadus.agents.roles');
    await this.platform.settings.update(
      'acadus.agents.roles',
      { ...rows, [role]: { engine, model } },
      'user',
    );
  }
}

export interface ProposalCall {
  command: string;
  args: string[];
}

/** An {@link ImplementationKb} that answers like acadus-kb does for the commands the flow uses. */
export class FakeKb implements ImplementationKb {
  readonly calls: string[][] = [];
  readonly proposals: ProposalCall[] = [];
  problem: string | undefined;
  folderPath: string | undefined;
  exe: string | undefined = '/fake/bin/acadus-kb';
  readOnlyMcp = false;
  trajectory: JsonObject | undefined;

  ideationProblem(): Promise<string | undefined> {
    return Promise.resolve(this.problem);
  }

  folder(): Promise<string | undefined> {
    return Promise.resolve(this.folderPath);
  }

  executable(): Promise<string | undefined> {
    return Promise.resolve(this.exe);
  }

  mcpReadOnlySupported(): Promise<boolean> {
    return Promise.resolve(this.readOnlyMcp);
  }

  run(args: readonly string[]): Promise<KbCliResult> {
    this.calls.push([...args]);
    return Promise.resolve(this.answer(args));
  }

  private failure(message: string, key: 'error' | 'reason' = 'error'): KbCliResult {
    return { ok: false, json: { status: 'failure', [key]: message }, failureMessage: message };
  }

  private success(json: JsonObject): KbCliResult {
    return { ok: true, json: { status: 'success', ...json }, failureMessage: '' };
  }

  private answer(args: readonly string[]): KbCliResult {
    const [area, command, third] = args;
    if (area !== 'ideation') return this.failure(`unexpected command ${args.join(' ')}`);
    if (command === 'show') {
      const id = third ?? '';
      if (id.includes('missing')) return this.failure(`no idea ${id}`);
      return this.success({
        kind: 'idea',
        id,
        frontmatter: {
          idea_id: id,
          type: 'hypothesis',
          title: 'Trust probe',
          statement: 'Developers calibrate trust better when uncertainty is shown.',
          status: 'active',
          version: 2,
        },
        current: {
          version: 2,
          type: 'hypothesis',
          statement: 'Developers calibrate trust better when uncertainty is shown.',
        },
        grounding: [
          {
            target: 'lovelace2024trust-5nqmw5#c3',
            relation: 'supports',
            evidence: 'showing uncertainty improved calibration',
          },
        ],
        ref: `acadus-kb:${KB_ID}/${id}@2`,
      });
    }
    if (command === 'trajectory') {
      if (this.trajectory) return this.success(this.trajectory);
      return this.success({
        events: [
          { at: '2026-10-01T10:00:00Z', kind: 'version', version: 1, statement: 'First statement' },
          {
            at: '2026-10-02T10:00:00Z',
            kind: 'version',
            version: 2,
            statement: 'Second statement',
          },
        ],
      });
    }
    if (command === 'suggest' || command === 'propose-edit') {
      const rest = args.slice(2);
      this.proposals.push({ command, args: [...rest] });
      const blob = JSON.stringify(args);
      const hasUser = args.some((a) => a.startsWith('--user='));
      if (blob.includes('NOUSER') && !hasUser) {
        return this.failure(
          'who is acting? pass --user EMAIL or set ACADUS_USER (this knowledge base has no git user.email)',
          'reason',
        );
      }
      if (blob.includes('BROKEN')) return this.failure('the idea moved to a later version');
      if (blob.includes('DUP')) return this.success({ filed: false, note: 'dropped before' });
      const kind = command === 'suggest' ? 'ideation-suggest' : 'ideation-edit';
      return this.success({
        proposal: `2026-10-31-${kind}-p${this.proposals.length}`,
        filed: true,
      });
    }
    return this.failure(`unexpected command ${args.join(' ')}`);
  }
}

export interface Harness {
  workspace: AcadusWorkspace;
  platform: TestPlatform;
  /** The temporary folder that holds everything the test makes. */
  scratch: string;
  /** The project: a git repository with one commit. */
  base: string;
  worktrees: string;
  agents: AgentScript;
  kb: FakeKb;
  plans: PlanService;
  impl: ImplementationService;
  feedback: FeedbackService;
  ops: ImplementationOps;
  /** What the scripted smoke runner answers. */
  smoke: { answer: (worktree: string) => SmokeResult | Promise<SmokeResult> };
  smokeCalls: { worktree: string; producer: string; params: Record<string, string> }[];
  git(dir?: string): GitWork;
  /** Writes the plan file; commits it unless told not to. */
  approvedPlan(options?: { commit?: boolean; smokeProducer?: string }): Promise<Plan>;
  /** What the scripted agent does in a worktree: adds `probe` (with tests unless told not to), commits, and answers. */
  agentWork(
    worktree: string,
    options?: { tests?: boolean; summary?: string },
  ): Promise<AgentResult>;
  writeFile(relative: string, text: string): Promise<void>;
}

export interface HarnessOptions {
  /** Do not register the fake knowledge base. */
  withoutKb?: boolean;
}

/**
 * A project that is a git repository with one commit, a fake knowledge base, a worktree folder in a scratch
 * directory, and a smoke runner a test scripts. The fake agent's default behaviour is an engineer that adds the
 * `probe` producer with `tests`, commits it, and answers with a summary. Real git, real files.
 */
export async function createHarness(
  temp: TempProjects,
  options: HarnessOptions = {},
): Promise<Harness> {
  const scratchProject = await temp.create(undefined, { prefix: 'acadus-impl-' });
  const scratch = scratchProject.dir;
  const base = path.join(scratch, 'project');
  const worktrees = path.join(scratch, 'worktrees');
  await mkdir(base, { recursive: true });

  const home = path.join(scratch, 'home');
  await mkdir(path.join(home, '.acadus'), { recursive: true });
  // The fake engine is every role's engine, as the layered configuration of the test machine says.
  await writeFile(
    path.join(home, '.acadus', 'acadus.conf'),
    'acadus.agents.default-engine = "fake"\n',
  );
  const env = new NodeEnvironment({ homeDir: home });
  const kb = new FakeKb();
  const { workspace, platform, fake } = createAgentTestWorkspace({
    root: base,
    defaultEngine: null,
    platform: {
      fs: new NodeFileSystem(),
      process: new NodeProcessRunner(env),
      env,
      clock: new SystemClock(),
      resources: sourceResources(),
    },
    registrations: [
      registerManifestServices,
      registerExecServices,
      registerExpServices,
      registerImplementationServices,
      (registry) => {
        if (!options.withoutKb) registry.register(ImplementationKbKey, () => kb);
      },
    ],
  });
  const agents = new AgentScript(fake, platform);
  // Hermetic: whether acadus-exp is installed on the machine must not change the job's MCP servers. A test that
  // wants the server turns the setting on and names a program.
  await platform.settings.update('acadus.implementation.mcp.exp', false, 'user');
  await platform.settings.update('acadus.implementation.worktreeRoot', worktrees, 'workspace');

  const git = (dir = base) => new GitWork(platform.process, dir);
  const writeProjectFile = async (relative: string, text: string) => {
    const target = path.join(base, ...relative.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, text);
  };

  await writeProjectFile('.acadus/manifest.yaml', VALID_MANIFEST);
  await writeProjectFile('.gitignore', '.acadus/runs/\n.acadus/agent-jobs/\nliterature/\n');
  await writeProjectFile('scripts/existing.py', "print('existing')\n");
  const init = await platform.process.run({ argv: ['git', 'init', '-q', '-b', 'main'], cwd: base });
  if (init.exitCode !== 0) throw new Error(`git init failed: ${init.stderr}`);
  for (const [key, value] of [
    ['user.email', 'test@example.org'],
    ['user.name', 'Test'],
  ] as const) {
    await platform.process.run({ argv: ['git', 'config', key, value], cwd: base });
  }
  await git().add('.acadus/manifest.yaml', '.gitignore', 'scripts/existing.py');
  await git().commit('Start the project');
  await writeProjectFile('literature/acadus-kb.toml', '[kb]\nname = "t"\n');
  kb.folderPath = path.join(base, 'literature');

  const impl = workspace.get(ImplementationServiceKey);
  const plans = workspace.get(PlanServiceKey);
  const smoke: Harness['smoke'] = {
    answer: () => ({
      passed: true,
      runId: 'probe-2026-10-31T10-00-00-001',
      message: 'probe-2026-10-31T10-00-00-001',
    }),
  };
  const smokeCalls: Harness['smokeCalls'] = [];
  impl.smokeRunner = {
    run: async (worktree, producer, config) => {
      smokeCalls.push({ worktree, producer: producer.id, params: config.params });
      return smoke.answer(worktree);
    },
  };

  const harness: Harness = {
    workspace,
    platform,
    scratch,
    base,
    worktrees,
    agents,
    kb,
    plans,
    impl,
    feedback: workspace.get(FeedbackServiceKey),
    ops: workspace.get(ImplementationOpsKey),
    smoke,
    smokeCalls,
    git,
    writeFile: writeProjectFile,
    async approvedPlan(opts = {}) {
      const plan: Plan = {
        id: PLAN_ID,
        idea: { idea: IDEA_ID, version: 2, kb: KB_ID },
        status: 'approved',
        createdAt: '2026-10-31T09:00:00Z',
        approvedAt: '2026-10-31T09:05:00Z',
        approvedBy: 'tester',
        title: 'Trust probe',
        brief: 'Measure calibration with and without uncertainty.',
        approach: 'Add a probe script.',
        acceptanceCriteria: [`Producer \`probe\` declares tests: ${IDEA_ID}@2.`],
        smoke: { producer: opts.smokeProducer ?? 'probe', target: null, params: { n: '5' } },
        outOfScope: ['The manuscript'],
      };
      await plans.write(plan);
      if ((opts.commit ?? true) === true)
        await git().commitFiles('Add plan', `.acadus/plans/${plan.id}.md`);
      return plan;
    },
    async agentWork(worktree, opts = {}) {
      await mkdir(path.join(worktree, 'scripts'), { recursive: true });
      await writeFile(path.join(worktree, 'scripts', 'probe.py'), "print('probe')\n");
      await writeFile(
        path.join(worktree, '.acadus', 'manifest.yaml'),
        manifestWithProbe(opts.tests ?? true),
      );
      const g = git(worktree);
      await g.add('scripts/probe.py');
      await g.commit('Add the probe script');
      await g.add('.acadus/manifest.yaml');
      await g.commit('Declare the probe producer');
      return { status: 'succeeded', text: opts.summary ?? SUMMARY_JSON };
    },
  };
  agents.behavior = (job) => harness.agentWork(job.workspace ?? worktrees);
  return harness;
}

export { renderPlan };
