import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { newJobId, PromptTemplates } from '../agents';
import { AgentServiceKey } from '../contracts/agents';
import type { Operation } from '../contracts/progress';
import { NO_OPERATION } from '../contracts/progress';
import { resolveSettings } from '../contracts/resolveSettings';
import type { SettingKey, SettingValue } from '../contracts/settingsRegistry';
import { type AcadusWorkspace, serviceKey } from '../contracts/workspace';
import type { AgentJob, AgentResult, McpServerConfig } from '../model/agents';
import type { JsonObject } from '../model/json';
import {
  type ImplementationRecord,
  ImplementationCheck,
  ImplementationState,
  type Plan,
  type RecordCheck,
  ideaRefShort,
} from '../model/implementation';
import type { Producer } from '../model/provenance';
import { ImplementationError } from './errors';
import { GitFailure, GitWork } from './gitWork';
import { type PlanService, PlanServiceKey } from './planService';
import { planPath, randomSuffix, renderPlan } from './plans';
import { allRecords, recordPath, writeRecord } from './record';
import { ImplementationKbKey, ManifestReaderKey } from './seams';
import { RunnerSmokeRunner, type SmokeResult, type SmokeRunner } from './smokeRunner';
import { encodeSummary, type ImplementationSummary, summaryFromJson } from './summary';
import { canonicalPath, isInside, isoSeconds } from './util';

/** The engines that can deny a tool by its name under `edit-and-run` (codex-cli refuses such a job). Used only with an acadus-kb that has no `--read-only` MCP mode. */
export const KB_DENY_ENGINES: ReadonlySet<string> = new Set(['claude-cli']);

/** acadus-kb tools that write (they file proposals or start sessions); denied when the server has no `--read-only` mode. */
export const KB_WRITE_TOOLS: readonly string[] = [
  'mark',
  'propose',
  'idea_suggest',
  'idea_ground',
  'idea_edit',
  'idea_contribute',
  'session_new',
  'session_say',
  'session_recap',
  'result_record',
  'transcript_extract',
];

/** The JSON Schema of the implement job's reply. Kotlin: `ImplementationService.SUMMARY_SCHEMA`. */
export const SUMMARY_SCHEMA = JSON.stringify({
  type: 'object',
  required: ['summary', 'deviations', 'assumptions_changed', 'hard'],
  properties: {
    summary: { type: 'string' },
    deviations: { type: 'array', items: { type: 'string' } },
    assumptions_changed: { type: 'array', items: { type: 'string' } },
    hard: { type: 'array', items: { type: 'string' } },
    revised_statement: { type: 'string' },
  },
});

/** The name the extension's own MCP server has in an implement job's server list. Kotlin: `acadus-ide`. */
export const IDE_MCP_SERVER_NAME = 'acadus-ide';

/** A job that is ready to run: the branch and the worktree exist and the running record is committed on the branch. */
export interface PreparedImplementation {
  plan: Plan;
  record: ImplementationRecord;
  /** Absolute path of the worktree. */
  worktree: string;
  job: AgentJob & { id: string };
  warnings: string[];
}

export interface ImplementationOutcome {
  record: ImplementationRecord;
  worktree: string;
  agent: AgentResult;
  summary: ImplementationSummary | undefined;
  warnings: string[];
  /** The record's state is `done`. */
  readonly done: boolean;
}

/** Where the newest record of a plan lives: the record and the checkout (worktree or project) that holds it. */
export interface FoundRecord {
  record: ImplementationRecord;
  dir: string;
}

/**
 * The implement flow: `prepare` makes the branch and the worktree and writes the running record, `execute`
 * runs the `implement` job and then the definition of done and finalizes the record on the branch. Merging
 * stays with the person. Kotlin: `ImplementationService`.
 */
export interface ImplementationService {
  /** Replaced by tests. */
  smokeRunner: SmokeRunner;
  /** The folder worktrees go under: the setting, else `<project parent>/.acadus-worktrees/<project>/`. */
  worktreeRoot(): Promise<string>;
  worktreePath(planId: string): Promise<string>;
  branchName(planId: string): string;
  prepare(
    planId: string,
    commitPlan?: boolean,
    operation?: Operation,
  ): Promise<PreparedImplementation>;
  /** Runs the job, then the checks, then writes the final record. Does not throw for a job that fails: the record says so. */
  execute(prepared: PreparedImplementation, operation?: Operation): Promise<ImplementationOutcome>;
  /** `prepare` and `execute` in one call. */
  implement(
    planId: string,
    commitPlan?: boolean,
    operation?: Operation,
  ): Promise<ImplementationOutcome>;
  /** The summary the agent gave for the plan's newest implementation, or `undefined` when it gave none. */
  loadSummary(planId: string): Promise<ImplementationSummary | undefined>;
  /** Adds the filed proposals' ids to the record on the branch and commits it. */
  recordSuggestions(planId: string, ids: readonly string[]): Promise<ImplementationRecord>;
  /** The newest record of `planId` and the checkout that holds it. */
  findRecord(planId: string): Promise<FoundRecord | undefined>;
  /** Whether the branch of the plan's implementation is merged into the project's current HEAD. */
  isMerged(planId: string): Promise<boolean>;
}
export const ImplementationServiceKey = serviceKey<ImplementationService>(
  'acadus.implementation.service',
);

const MANIFEST_PATH = '.acadus/manifest.yaml';

export class ImplementationServiceImpl implements ImplementationService {
  smokeRunner: SmokeRunner;

  constructor(private readonly workspace: AcadusWorkspace) {
    this.smokeRunner = new RunnerSmokeRunner(workspace);
  }

  private get platform() {
    return this.workspace.platform;
  }

  private get base(): string {
    return this.workspace.root;
  }

  private get plans(): PlanService {
    return this.workspace.get(PlanServiceKey);
  }

  private git(dir: string, operation?: Operation): GitWork {
    return new GitWork(this.platform.process, dir, operation ? { token: operation.token } : {});
  }

  private settings() {
    const settings = this.platform.settings;
    return resolveSettings(<K extends SettingKey>(key: K): SettingValue<K> => settings.get(key));
  }

  async worktreeRoot(): Promise<string> {
    const configured = this.platform.settings.get('acadus.implementation.worktreeRoot').trim();
    // A relative setting is read from the project folder (Kotlin used the IDE process's working directory).
    if (configured.length > 0) return path.resolve(this.base, configured);
    const dir = await canonicalPath(this.platform.fs, this.base);
    const parent = path.dirname(dir);
    return path.join(parent === dir ? dir : parent, '.acadus-worktrees', path.basename(dir));
  }

  async worktreePath(planId: string): Promise<string> {
    return path.join(await this.worktreeRoot(), planId);
  }

  branchName(planId: string): string {
    return `acadus/${planId}`;
  }

  async prepare(
    planId: string,
    commitPlan = false,
    operation: Operation = NO_OPERATION,
  ): Promise<PreparedImplementation> {
    const { fs, clock, settings: settingValues } = this.platform;
    const plan = await this.plans.load(planId);
    if (plan.status !== 'approved') {
      throw new ImplementationError(
        `Plan ${plan.id} is ${plan.status}. Only an approved plan can be implemented.`,
      );
    }
    const git = this.git(this.base, operation);
    if (!(await git.isRepository())) {
      throw new ImplementationError(
        'The project is not a git repository, and an implementation needs a branch. Run `git init` and make a first commit.',
      );
    }
    if ((await git.head()) === undefined) {
      throw new ImplementationError(
        'The project has no commits yet. Commit once, so the branch has something to start from.',
      );
    }
    const warnings: string[] = [];

    const rel = planPath(plan.id);
    if (!(await git.isCommittedUnchanged(rel))) {
      if (!commitPlan) {
        throw new ImplementationError(
          `The plan file ${rel} is not committed as it is on disk, so the worktree would not have it. Commit it first, or let Acadus commit it.`,
        );
      }
      await git.commitFiles(`Add plan ${plan.id}`, rel);
    }
    const commit = await git.head();
    if (commit === undefined) throw new ImplementationError('The project has no commits yet.');
    const dirty = await git.dirtyPaths(['.acadus/runs/', '.acadus/agent-jobs/']);
    if (dirty.length > 0) {
      warnings.push(
        `${dirty.length} file(s) in the project have uncommitted changes. The branch starts from commit ${commit.slice(0, 10)}, so the agent does not see them.`,
      );
    }

    const branch = this.branchName(plan.id);
    if (await git.branchExists(branch)) {
      throw new ImplementationError(
        `The branch ${branch} already exists, so this plan was implemented or started before. Review or delete that branch (and its worktree) before starting again.`,
      );
    }
    const root = await this.worktreeRoot();
    if (isInside(await canonicalPath(fs, root), await canonicalPath(fs, this.base))) {
      throw new ImplementationError(
        `The worktree folder ${root} is inside the project. Choose a folder outside it in the Acadus settings (acadus.implementation.worktreeRoot).`,
      );
    }
    if ((await fs.stat(root))?.type !== 'directory') {
      try {
        await fs.mkdir(root, { recursive: true });
      } catch {
        throw new ImplementationError(
          `The worktree folder ${root} does not exist and could not be created. Choose another in the Acadus settings (acadus.implementation.worktreeRoot).`,
        );
      }
    }
    const worktree = path.join(root, plan.id);
    if ((await fs.stat(worktree)) !== undefined) {
      throw new ImplementationError(
        `${worktree} already exists. Remove it or choose another worktree folder.`,
      );
    }

    const template = await new PromptTemplates(this.platform.resources).load('implement');
    const resolved = await this.workspace.get(AgentServiceKey).resolve('implement');
    const trimmed = plan.id.replace(/^plan-/, '');
    const slug = trimmed.slice(0, Math.max(0, trimmed.length - 7));
    const implId = `impl-${slug.length > 0 ? slug : 'work'}-${randomSuffix()}`;
    const jobId = newJobId('implement', clock.now());

    try {
      await git.worktreeAdd(worktree, branch, commit);
    } catch (error) {
      if (error instanceof GitFailure) {
        throw new ImplementationError(`The worktree could not be created: ${error.message}`);
      }
      throw error;
    }
    const record: ImplementationRecord = {
      format: 'acadus-implementation/1',
      id: implId,
      plan: plan.id,
      idea: { idea: plan.idea.idea, version: plan.idea.version, kb: plan.idea.kb ?? null },
      agent: { job_id: jobId, engine: resolved.engineId, model: resolved.model },
      branch,
      base_commit: commit,
      head_commit: null,
      producers: [],
      checks: [],
      suggestions: [],
      state: ImplementationState.RUNNING,
      created_at: isoSeconds(clock),
      ended_at: null,
    };
    try {
      await writeRecord(fs, worktree, record);
      await this.git(worktree, operation).commitFiles(
        `Start implementation ${record.id}`,
        recordPath(record.id),
      );
    } catch (error) {
      await git.worktreeRemove(worktree);
      await git.deleteBranch(branch);
      throw new ImplementationError(
        `The implementation record could not be committed on the branch: ${(error as Error).message}`,
      );
    }

    const system = template.render({
      plan_id: plan.id,
      idea_ref: ideaRefShort(plan.idea),
      idea_id: plan.idea.idea,
      idea_version: String(plan.idea.version),
      branch,
      base_commit: commit,
    });
    const limits = this.settings();
    const wantKb = settingValues.get('acadus.implementation.mcp.kb');
    // `acadus-kb serve mcp --read-only` offers no tool that writes or costs money, so every engine may have it and
    // nothing needs denying. An older acadus-kb has no such flag (its `serve --help` does not list it): the server
    // then goes only to an engine that can deny its write tools by name (KB_DENY_ENGINES), with a warning for the others.
    const kbFlag =
      wantKb &&
      (await this.workspace
        .get(ImplementationKbKey)
        .mcpReadOnlySupported()
        .catch(() => false));
    const kbReadOnly = kbFlag || KB_DENY_ENGINES.has(resolved.engineId);
    const denyKbTools = !kbFlag && kbReadOnly;
    if (wantKb && !kbReadOnly) {
      warnings.push(
        `acadus-kb was not given to the agent: this acadus-kb has no read-only MCP mode (\`serve mcp --read-only\`), and the engine ${resolved.engineId} cannot deny tools by name. ` +
          'Upgrade acadus-kb, or use claude-cli for the implement role to let the agent read the knowledge base. The plan already holds the idea.',
      );
    }
    const servers = await this.mcpServers(worktree, kbReadOnly, kbFlag, limits.acadusExpExecutable);
    const ideIncluded = servers.some((server) => server.name === IDE_MCP_SERVER_NAME);
    const job: AgentJob & { id: string } = {
      id: jobId,
      role: 'implement',
      kind: 'agentic',
      prompt: `Implement this plan.\n\n${renderPlan(plan)}`,
      systemPrompt: system,
      workspace: worktree,
      permissions: {
        profile: 'edit-and-run',
        allowedTools: [],
        deniedTools: denyKbTools ? KB_WRITE_TOOLS.map((tool) => `mcp__acadus-kb__${tool}`) : [],
      },
      mcp: servers,
      output: { type: 'json-schema', schema: SUMMARY_SCHEMA },
      limits: {
        timeoutMs: limits.implementationTimeoutMinutes * 60_000,
        maxCostUsd: limits.implementationMaxCostUsd > 0 ? limits.implementationMaxCostUsd : null,
      },
      promptTemplate: template.ref,
      ...(ideIncluded ? { env: this.platform.mcp.environment() } : {}),
    };
    return { plan, record, worktree, job, warnings };
  }

  async execute(
    prepared: PreparedImplementation,
    operation: Operation = NO_OPERATION,
  ): Promise<ImplementationOutcome> {
    const result = await this.workspace.get(AgentServiceKey).run(prepared.job, operation);
    const parsed = result.parsed;
    const summary =
      typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? summaryFromJson(parsed)
        : undefined;
    const record = await this.finalize(prepared, result, operation);
    if (summary !== undefined) await this.saveSummary(prepared.job.id, summary);
    this.platform.events.emit('implementationChanged', { id: record.id });
    return {
      record,
      worktree: prepared.worktree,
      agent: result,
      summary,
      warnings: prepared.warnings,
      done: record.state === ImplementationState.DONE,
    };
  }

  async implement(
    planId: string,
    commitPlan = false,
    operation: Operation = NO_OPERATION,
  ): Promise<ImplementationOutcome> {
    return this.execute(await this.prepare(planId, commitPlan, operation), operation);
  }

  private async finalize(
    p: PreparedImplementation,
    result: AgentResult,
    operation: Operation,
  ): Promise<ImplementationRecord> {
    const { fs, clock, log } = this.platform;
    const git = this.git(p.worktree);
    const now = isoSeconds(clock);

    if (result.status === 'cancelled') {
      const head = (await git.head()) ?? null;
      const abandoned: ImplementationRecord = {
        ...p.record,
        head_commit: head,
        state: ImplementationState.ABANDONED,
        ended_at: now,
      };
      await this.commitRecord(
        p.worktree,
        abandoned,
        `Record that implementation ${p.record.id} was abandoned`,
      );
      return abandoned;
    }

    try {
      await git.addAllExceptRecords();
      if (await git.hasStaged()) {
        await git.commit(`Commit the remaining changes of implementation ${p.record.id}`);
      }
    } catch (error) {
      // The record names the head either way, and the checks look at what is committed. The Kotlin plugin keeps
      // quiet here too (see PORT_NOTES); the log says why the leftovers are not in a commit.
      log.warn(
        `Committing the remaining changes of implementation ${p.record.id} failed: ${(error as Error).message}`,
      );
    }
    const head = (await git.head()) ?? p.record.base_commit;

    const reader = this.workspace.get(ManifestReaderKey);
    const manifestFile = path.join(p.worktree, '.acadus', 'manifest.yaml');
    let problems: string[];
    let producers: Producer[] = [];
    if ((await fs.stat(manifestFile))?.type !== 'file') {
      problems = ['There is no .acadus/manifest.yaml in the worktree.'];
    } else {
      try {
        const parsed = reader.parse(await fs.readText(manifestFile), manifestFile);
        producers = parsed.producers;
        problems = parsed.problems;
      } catch (error) {
        problems = [`The manifest cannot be read: ${(error as Error).message}`];
      }
    }
    const baseManifest = await git.showFile(p.record.base_commit, MANIFEST_PATH);
    let beforeProducers: Producer[] = [];
    if (baseManifest !== undefined) {
      try {
        beforeProducers = reader.parse(baseManifest, MANIFEST_PATH).producers;
      } catch {
        beforeProducers = [];
      }
    }
    const before = new Map(beforeProducers.map((producer) => [producer.id, producer]));
    const changed = producers.filter(
      (producer) => !isDeepStrictEqual(before.get(producer.id), producer),
    );

    const checks: RecordCheck[] = [];
    const manifestOk = problems.length === 0;
    checks.push({
      check: ImplementationCheck.MANIFEST,
      status: manifestOk ? 'passed' : 'failed',
      message: manifestOk ? null : problems.join('; ').slice(0, 1500),
    });
    const idea = p.plan.idea;
    const ideaRef = ideaRefShort(idea);
    const testing = changed.filter((c) =>
      c.tests.some((t) => t.idea === idea.idea && t.version === idea.version),
    );
    if (testing.length > 0) {
      checks.push({ check: ImplementationCheck.TESTS, status: 'passed', message: null });
    } else if (changed.length === 0) {
      checks.push({
        check: ImplementationCheck.TESTS,
        status: 'failed',
        message: `The manifest has no added or changed producer, so none declares tests: ${ideaRef}.`,
      });
    } else {
      checks.push({
        check: ImplementationCheck.TESTS,
        status: 'failed',
        message: `No added or changed producer (${changed.map((c) => c.id).join(', ')}) declares tests: ${ideaRef}.`,
      });
    }
    const agentOk = result.status === 'succeeded' || result.status === 'invalid_output';
    // An agent may rename the planned producer to fit the manifest's rules. When the planned id is gone and exactly
    // one producer was added or changed, that one is the smoke producer, and the check's message says so.
    const planned = producers.find((producer) => producer.id === p.plan.smoke.producer);
    const renamed = planned === undefined && changed.length === 1 ? changed[0] : undefined;
    const smokeProducer = planned ?? renamed;
    if (!agentOk) {
      checks.push({
        check: ImplementationCheck.SMOKE,
        status: 'skipped',
        message: `The agent job ended as ${result.status.replaceAll('_', ' ')}, so the smoke run was not started.`,
      });
    } else if (!manifestOk) {
      checks.push({
        check: ImplementationCheck.SMOKE,
        status: 'skipped',
        message: 'The manifest is not valid, so the smoke run was not started.',
      });
    } else if (smokeProducer === undefined) {
      checks.push({
        check: ImplementationCheck.SMOKE,
        status: 'failed',
        message: `The plan's smoke producer '${p.plan.smoke.producer}' is not in the manifest.`,
      });
    } else {
      let smoke: SmokeResult;
      try {
        smoke = await this.smokeRunner.run(p.worktree, smokeProducer, p.plan.smoke, operation);
      } catch (error) {
        smoke = {
          passed: false,
          runId: null,
          message: `The smoke run could not start: ${(error as Error).message}`,
        };
      }
      const note =
        renamed !== undefined
          ? ` (the plan named '${p.plan.smoke.producer}'; ran '${renamed.id}', the only producer added or changed)`
          : '';
      const message = `${smoke.message ?? ''}${note}`.slice(0, 1900);
      checks.push({
        check: ImplementationCheck.SMOKE,
        status: smoke.passed ? 'passed' : 'failed',
        message: message.trim().length > 0 ? message : null,
      });
    }
    const allPassed = checks.every((check) => check.status === 'passed') && agentOk;
    const final: ImplementationRecord = {
      ...p.record,
      head_commit: head,
      producers: changed.map((c) => c.id),
      checks,
      state: allPassed ? ImplementationState.DONE : ImplementationState.FAILED,
      ended_at: now,
    };
    await this.commitRecord(
      p.worktree,
      final,
      `Record the outcome of implementation ${p.record.id}`,
    );
    return final;
  }

  /** Writes the record and commits just that file. A failed commit is ignored: the file on disk is the record. */
  private async commitRecord(
    worktree: string,
    record: ImplementationRecord,
    message: string,
  ): Promise<void> {
    await writeRecord(this.platform.fs, worktree, record);
    try {
      await this.git(worktree).commitFiles(message, recordPath(record.id));
    } catch (error) {
      this.platform.log.warn(
        `The record of implementation ${record.id} was written but not committed: ${(error as Error).message}`,
      );
    }
  }

  private summaryFile(jobId: string): string {
    return this.workspace.resolve('.acadus', 'agent-jobs', `${jobId}.summary.json`);
  }

  /** Keeps the agent's summary next to its job record (local, not in git), so feedback can be drafted later. Failures are ignored. */
  private async saveSummary(jobId: string, summary: ImplementationSummary): Promise<void> {
    try {
      await this.platform.fs.writeFileAtomic(this.summaryFile(jobId), encodeSummary(summary));
    } catch (error) {
      this.platform.log.warn(
        `The summary of job ${jobId} could not be saved: ${(error as Error).message}`,
      );
    }
  }

  async loadSummary(planId: string): Promise<ImplementationSummary | undefined> {
    const found = await this.findRecord(planId);
    if (!found) return undefined;
    try {
      const text = await this.platform.fs.readText(this.summaryFile(found.record.agent.job_id));
      const parsed = JSON.parse(text) as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
      return summaryFromJson(parsed as JsonObject);
    } catch {
      return undefined;
    }
  }

  async recordSuggestions(planId: string, ids: readonly string[]): Promise<ImplementationRecord> {
    const found = await this.findRecord(planId);
    if (!found) {
      throw new ImplementationError(`There is no implementation record for plan ${planId}.`);
    }
    const updated: ImplementationRecord = {
      ...found.record,
      suggestions: [...new Set([...(found.record.suggestions ?? []), ...ids])],
    };
    await this.commitRecord(
      found.dir,
      updated,
      `Record the suggestions filed for implementation ${found.record.id}`,
    );
    this.platform.events.emit('implementationChanged', { id: updated.id });
    return updated;
  }

  async findRecord(planId: string): Promise<FoundRecord | undefined> {
    const { fs } = this.platform;
    const candidates: string[] = [];
    for (const dir of [await this.worktreePath(planId), this.base]) {
      if ((await fs.stat(dir))?.type === 'directory') candidates.push(dir);
    }
    let best: FoundRecord | undefined;
    for (const dir of candidates) {
      for (const record of await allRecords(fs, dir)) {
        if (record.plan !== planId) continue;
        if (best === undefined || record.created_at > best.record.created_at)
          best = { record, dir };
      }
    }
    return best;
  }

  async isMerged(planId: string): Promise<boolean> {
    const git = this.git(this.base);
    const head = await git.head();
    if (head === undefined) return false;
    const found = await this.findRecord(planId);
    const tip =
      (await git.resolve(this.branchName(planId))) ?? found?.record.head_commit ?? undefined;
    if (tip === undefined) return false;
    return tip !== found?.record.base_commit && (await git.isAncestor(tip, head));
  }

  private async mcpServers(
    worktree: string,
    withKb: boolean,
    kbFlag: boolean,
    acadusExpConfigured: string,
  ): Promise<McpServerConfig[]> {
    const { settings, mcp, process, env } = this.platform;
    const servers: McpServerConfig[] = [];
    if (settings.get('acadus.implementation.mcp.ide')) {
      const config = mcp.serverConfig();
      if (config) servers.push({ ...config, name: IDE_MCP_SERVER_NAME });
    }
    if (settings.get('acadus.implementation.mcp.kb') && withKb) {
      try {
        const kb = this.workspace.get(ImplementationKbKey);
        const folder = await kb.folder();
        const executable = await kb.executable();
        if (executable !== undefined && folder !== undefined) {
          servers.push({
            type: 'stdio',
            name: 'acadus-kb',
            command: executable,
            args: ['--kb', folder, 'serve', 'mcp', ...(kbFlag ? ['--read-only'] : [])],
            env: {},
          });
        }
      } catch (error) {
        this.platform.log.warn(
          `acadus-kb could not be offered to the agent: ${(error as Error).message}`,
        );
      }
    }
    if (settings.get('acadus.implementation.mcp.exp')) {
      const executable = await process.findExecutable(
        acadusExpConfigured.length > 0 ? acadusExpConfigured : 'acadus-exp',
        {
          extraDirs: [
            path.join(env.homeDir, '.local', 'bin'),
            path.join(this.base, '.venv', 'bin'),
          ],
          cwd: this.base,
        },
      );
      if (executable !== undefined) {
        servers.push({
          type: 'stdio',
          name: 'acadus-exp',
          command: executable,
          args: ['--project', worktree, 'serve', 'mcp'],
          env: {},
        });
      }
    }
    return servers;
  }
}
