import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type JsonObject,
  type Operation,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  SystemClock,
  registerAgentServices,
  registerConfigServices,
} from '../../src';
import {
  GitWork,
  type ImplementationKb,
  ImplementationKbKey,
  ImplementationServiceKey,
  FeedbackServiceKey,
  PlanServiceKey,
  decodeRecord,
  recordFile,
  registerImplementationServices,
  type KbCliResult,
} from '../../src/implementation';
import { createTestWorkspace, sourceResources } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { SchemaCheck } from './schemaCheck';

/**
 * Opt-in, never part of the default run (the name ends in `agent-integration.test.ts`): runs the whole flow with a
 * real agent on a tiny scratch project. A real acadus-kb knowledge base with one trivial idea, a plan from a real
 * `plan` job, an implement job with acadus-exp over MCP, the smoke run with acadus-exp, and feedback filed in the
 * scratch knowledge base. It makes real model calls, kept small (6 minutes and 1 USD), so it runs only with
 * `ACADUS_REAL_AGENT=1` and the tool paths in `ACADUS_KB_BIN` and `ACADUS_EXP_BIN`:
 * `ACADUS_REAL_AGENT=1 npm run test:agent-integration -w packages/core`. A missing tool skips the case.
 * Kotlin: `ImplementationAgentIntegrationTest`.
 */
const enabled = process.env['ACADUS_REAL_AGENT'] === '1';
const kbBin = process.env['ACADUS_KB_BIN'] ?? '';
const expBin = process.env['ACADUS_EXP_BIN'] ?? '';

function runs(program: string, ...args: string[]): boolean {
  try {
    execFileSync(program, args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!enabled)('the implement flow with a real agent (ACADUS_REAL_AGENT=1)', () => {
  const projects = useTempProjects();

  for (const [engine, program] of [
    ['claude-cli', 'claude'],
    ['codex-cli', 'codex'],
  ] as const) {
    it(`works end to end with ${engine}`, async (context) => {
      if (!runs(kbBin, '--version') || !runs(expBin, '--version')) {
        context.skip();
        return;
      }
      if (!runs(program, '--version')) {
        context.skip();
        return;
      }
      const scratch = (await projects.create(undefined, { prefix: 'acadus-impl-int-' })).dir;
      const base = path.join(scratch, 'project');
      await mkdir(path.join(base, '.acadus'), { recursive: true });
      await writeFile(path.join(base, '.acadus', 'manifest.yaml'), 'version: 1\nproducers: []\n');
      await writeFile(
        path.join(base, '.gitignore'),
        '.acadus/runs/\n.acadus/agent-jobs/\n.acadus-kb/\nliterature/\n',
      );
      const sh = (cwd: string, ...cmd: string[]) =>
        execFileSync(cmd[0] as string, cmd.slice(1), {
          cwd,
          encoding: 'utf8',
          env: { ...process.env, ACADUS_USER: 'test@example.org' },
        });
      sh(base, 'git', 'init', '-q', '-b', 'main');
      sh(base, 'git', 'config', 'user.email', 'test@example.org');
      sh(base, 'git', 'config', 'user.name', 'Test');
      sh(base, 'git', 'add', '.acadus/manifest.yaml', '.gitignore');
      sh(base, 'git', 'commit', '-q', '-m', 'Start the project');
      sh(base, kbBin, '-q', 'init', 'literature', '--name', 'scratch', '--no-git');
      const kbFolder = path.join(base, 'literature');
      sh(kbFolder, kbBin, '--kb', kbFolder, '-q', 'extensions', 'enable', 'ideation');
      const created = sh(
        kbFolder,
        kbBin,
        '--kb',
        kbFolder,
        '-q',
        'ideation',
        'new',
        '--type',
        'hypothesis',
        '--title',
        'Sum of one to ten',
        '--statement',
        'A one-file Python script can compute the sum of 1 to 10 and write it to out/sum.json, and a run of it is reproducible.',
        '--user',
        'test@example.org',
      );
      const ideaId = /"id": "(idea-[a-z0-9-]+)"/.exec(created)?.[1];
      expect(ideaId).toBeDefined();

      const home = path.join(scratch, 'home');
      await mkdir(path.join(home, '.acadus'), { recursive: true });
      const env = new NodeEnvironment({ homeDir: home });
      const processes = new NodeProcessRunner(env);
      // The knowledge base seam over the real acadus-kb: the last JSON line of the output is the result.
      const kb: ImplementationKb = {
        ideationProblem: () => Promise.resolve(undefined),
        folder: () => Promise.resolve(kbFolder),
        executable: () => Promise.resolve(kbBin),
        mcpReadOnlySupported: async () => {
          const help = await processes.run({ argv: [kbBin, 'serve', '--help'] });
          return help.stdout.includes('--read-only');
        },
        run: async (args: readonly string[], _operation: Operation): Promise<KbCliResult> => {
          const result = await processes.run({
            argv: [kbBin, '--kb', kbFolder, '-q', ...args],
            cwd: kbFolder,
            env: { ACADUS_USER: undefined },
            timeoutMs: 120_000,
          });
          const last = result.stdout
            .trim()
            .split('\n')
            .reverse()
            .find((line) => line.startsWith('{'));
          let json: JsonObject | undefined;
          try {
            json = last ? (JSON.parse(last) as JsonObject) : undefined;
          } catch {
            json = undefined;
          }
          const ok = result.exitCode === 0 && json?.['status'] !== 'failure';
          const message =
            (typeof json?.['error'] === 'string' ? json['error'] : undefined) ??
            (typeof json?.['reason'] === 'string' ? json['reason'] : undefined) ??
            result.stderr.trim().split('\n').pop() ??
            `exit code ${result.exitCode}`;
          return { ok, json, failureMessage: message };
        },
      };
      const { workspace, platform } = createTestWorkspace({
        root: base,
        platform: {
          fs: new NodeFileSystem(),
          process: processes,
          env,
          clock: new SystemClock(),
          resources: sourceResources(),
        },
        registrations: [
          registerConfigServices,
          registerAgentServices,
          registerImplementationServices,
          (registry) => registry.register(ImplementationKbKey, () => kb),
        ],
      });
      await platform.settings.update(
        'acadus.agents.roles',
        { plan: { engine }, implement: { engine } },
        'user',
      );
      await platform.settings.update('acadus.knowledgeBase.executablePath', kbBin, 'user');
      await platform.settings.update('acadus.runner.acadusExpExecutable', expBin, 'user');
      await platform.settings.update('acadus.implementation.timeoutMinutes', 6, 'user');
      await platform.settings.update('acadus.implementation.maxCostUsd', 1, 'user');
      await platform.settings.update('acadus.implementation.mcp.ide', false, 'user');
      await platform.settings.update(
        'acadus.implementation.worktreeRoot',
        path.join(scratch, 'worktrees'),
        'workspace',
      );

      const plans = workspace.get(PlanServiceKey);
      const impl = workspace.get(ImplementationServiceKey);
      // The smoke run through acadus-exp in the worktree (the runner of workstream C5 is not needed for this check).
      impl.smokeRunner = {
        run: async (worktree, producer) => {
          const result = await processes.run({
            argv: [expBin, '--project', worktree, 'run', producer.id],
            cwd: worktree,
            timeoutMs: 300_000,
          });
          return {
            passed: result.exitCode === 0,
            runId: null,
            message:
              result.exitCode === 0
                ? 'acadus-exp run finished'
                : (result.stderr.trim().split('\n').pop() ?? `exit code ${result.exitCode}`),
          };
        },
      };
      const draft = await plans.planFromIdea(ideaId as string);
      const approved = await plans.approve(draft.id, 'integration-test');
      await new GitWork(processes, base).commitFiles(
        `Add plan ${approved.id}`,
        `.acadus/plans/${approved.id}.md`,
      );

      const outcome = await impl.implement(approved.id);
      const record = outcome.record;
      expect(record.state).not.toBe('running');
      expect(record.base_commit).toMatch(/^[0-9a-f]{40}$/);
      const file = recordFile(outcome.worktree, record.id);
      expect(
        SchemaCheck.implementationRecord().validate(JSON.parse(await readFile(file, 'utf8'))),
      ).toEqual([]);

      // A real run often has nothing hard to report; file one proposal of each kind anyway, so the real CLI is exercised.
      const feedback = workspace.get(FeedbackServiceKey);
      const drafts = outcome.summary ? feedback.draft(approved, outcome.summary) : [];
      const probes = [
        ...drafts,
        {
          kind: 'ideation-suggest' as const,
          ideaId: ideaId as string,
          type: 'question',
          label: 'Does it hold for 1 to 100',
          statement: 'Does the script still reproduce for 1 to 100?',
          rationale: 'Integration test.',
        },
        {
          kind: 'ideation-edit' as const,
          ideaId: ideaId as string,
          type: '',
          label: '',
          statement:
            'A one-file Python script computes the sum of 1 to 10 into out/sum.json, reproducibly.',
          rationale: 'Integration test.',
        },
      ];
      const filed = await feedback.file(probes);
      expect(filed).toHaveLength(probes.length);
      await impl.recordSuggestions(
        approved.id,
        filed.map((f) => f.id),
      );
      const reread = decodeRecord(JSON.parse(await readFile(file, 'utf8')));
      expect(reread?.suggestions).toEqual(filed.map((f) => f.id));
    });
  }
});
