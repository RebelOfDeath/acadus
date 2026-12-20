import { registerConfigServices } from '../../src/config';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { NO_OPERATION, NodeEnvironment, NodeProcessRunner } from '../../src';
import { FeedbackServiceKey, registerImplementationServices } from '../../src/implementation';
import { IdeationServiceKey, registerIdeationServices } from '../../src/ideation';
import {
  KbReverseProxy,
  KbUpstreams,
  KbServers,
  isVersionAtLeast,
  kbHelpMentions,
  localKbProxyTarget,
  registerKbServices,
  runKb,
} from '../../src/kb';
import { registerRecordServices } from '../../src/records';
import {
  DiscussResultServiceKey,
  TrajectoryServiceKey,
  registerTrajectoryServices,
} from '../../src/trajectory';
import { type KbTestWorkspace, kbWorkspace, tempDir } from './support';

/**
 * Opt-in tests against the real acadus-kb CLI (`npm run test:tools`). They skip when `acadus-kb` 2.0.0 or newer
 * is missing: set `ACADUS_KB_BIN` to a program, or have `acadus-kb` on `PATH` or in `~/.local/bin`.
 *
 * Every test works in a temporary project with a temporary home folder and a Git configuration of its own, in a
 * knowledge base created for the test. Nothing reads or writes the knowledge bases of the person running them (for
 * example under `~/knowledgebase`), and nothing talks to a server: subscriptions are written and checked by the
 * CLI, never pulled. No model is called.
 */

function findBinary(): string | undefined {
  const candidates = [
    process.env['ACADUS_KB_BIN'],
    ...(process.env['PATH'] ?? '').split(path.delimiter).map((d) => path.join(d, 'acadus-kb')),
    path.join(os.homedir(), '.local', 'bin', 'acadus-kb'),
  ].filter((c): c is string => c !== undefined && c !== '');
  return candidates.find((c) => existsSync(c));
}

function versionOf(bin: string | undefined): string | undefined {
  if (!bin) return undefined;
  try {
    return execFileSync(bin, ['--version'], { encoding: 'utf8', timeout: 30_000 })
      .replace(/^acadus-kb\s*/, '')
      .trim();
  } catch {
    return undefined;
  }
}

const BIN = findBinary();
const VERSION = versionOf(BIN);
const usable = BIN !== undefined && VERSION !== undefined && isVersionAtLeast(VERSION, '2.0.0');

vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

const process_ = new NodeProcessRunner(new NodeEnvironment());

const IDEA_STATEMENT = 'Deeper models score higher.';
const RUN = 'train-2026-10-31T10-00-00-001';

async function fresh(
  options: { ideation?: boolean } = {},
): Promise<KbTestWorkspace & { ideaId: string }> {
  const home = await tempDir('acadus-kb-int-home-');
  const gitconfig = path.join(home, 'gitconfig');
  await writeFile(gitconfig, '[user]\n\temail = tester@example.org\n\tname = Tester\n');
  const t = await kbWorkspace({
    executable: BIN as string,
    home,
    env: {
      // Without `claude` on the path, Connect Agents installs the skill and registers nothing.
      PATH: '/usr/bin:/bin',
      HOME: home,
      LANG: 'en_US.UTF-8',
      GIT_CONFIG_GLOBAL: gitconfig,
      GIT_CONFIG_NOSYSTEM: '1',
    },
    // A `.git` entry makes the project count as a repository, so `init` leaves the history to it.
    files: { '.git/HEAD': 'ref: refs/heads/main\n' },
    registrations: [
      registerConfigServices,
      registerKbServices,
      registerTrajectoryServices,
      registerIdeationServices,
      registerRecordServices,
      registerImplementationServices,
    ],
  });
  let ideaId = '';
  if (options.ideation !== false) {
    await t.kb.create();
    const root = await t.kb.root();
    const run = (args: string[]) =>
      runKb(t.platform.process, {
        executable: BIN as string,
        kbRoot: root,
        args,
        cwd: root,
        timeoutMs: 120_000,
      });
    expect((await run(['extensions', 'enable', 'ideation'])).ok).toBe(true);
    const made = await run([
      'ideation',
      'new',
      '--type=hypothesis',
      '--title=Depth helps',
      `--statement=${IDEA_STATEMENT}`,
      '--user=tester@example.org',
    ]);
    expect(made.ok, made.failureMessage()).toBe(true);
    ideaId = String((made.json?.['idea'] as { id: string }).id);
  }
  return Object.assign(t, { ideaId });
}

describe.skipIf(!usable)(`the real acadus-kb ${VERSION ?? '(not installed)'}`, () => {
  it('runs, is new enough, and answers its probes', async () => {
    const t = await kbWorkspace({ executable: BIN as string });
    const tool = await t.kb.tool();
    expect(tool.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(await t.kb.toolProblem()).toBeUndefined();
    expect(await t.kb.resolvedExecutable()).toBe(BIN);
    expect(await t.kb.sessionSeedSupported()).toBe(
      await kbHelpMentions(process_, BIN as string, ['ideation', 'session', 'new'], '--seed'),
    );
    expect(typeof (await t.kb.mcpReadOnlySupported())).toBe('boolean');
    expect(typeof (await t.kb.contributeSupported())).toBe('boolean');
  });

  it('creates a knowledge base in the project and plans a sync that costs nothing', async () => {
    const t = await fresh({ ideation: false });
    const root = await t.kb.create();

    expect(root).toBe(path.join(t.root, 'literature'));
    const toml = await readFile(path.join(root, 'acadus-kb.toml'), 'utf8');
    expect(toml).toContain(`name = "${t.workspace.name}"`);
    const status = await t.kb.status();
    expect(status.present).toBe(true);
    expect(status.name).toBe(t.workspace.name);
    expect(status.papers).toBe(0);
    const plan = await t.kb.planSync();
    expect(plan).toMatchObject({ papers: 0, cards: 0, estimatedCostUsd: 0 });
    expect(plan.raw).toHaveProperty('estimated_cost_usd');
    // The project is a repository, so the knowledge base has no history of its own.
    expect(await readFile(path.join(root, '.gitignore'), 'utf8')).toBeTruthy();
    expect(existsSync(path.join(root, '.git'))).toBe(false);
  });

  it('installs the skill and points CLAUDE.md at it when Claude Code is not on the path', async () => {
    const t = await fresh({ ideation: false });
    await t.kb.create();

    const steps = await t.kb.connectAgents();

    expect(existsSync(path.join(t.root, '.claude', 'skills', 'acadus-kb', 'SKILL.md'))).toBe(true);
    expect(await readFile(path.join(t.root, 'CLAUDE.md'), 'utf8')).toContain(
      '## Literature knowledge base',
    );
    expect(steps.length).toBeGreaterThan(0);
    if (!(await t.platform.process.findExecutable('claude'))) {
      expect(steps.at(-1)).toContain('Claude Code was not reachable');
      expect(t.platform.state.get('acadus.kb.agentsConnected').path).toBe('');
    }
  });

  it('writes subscriptions the real parser accepts, and takes them back', async () => {
    const t = await fresh({ ideation: false });
    const root = await t.kb.create();
    const server = 'https://kb.example.org';

    const added = await t.kb.subscribe(server, [
      { slug: 'hall', name: 'HALL', kind: 'shared', role: 'reader' },
      { slug: 'all', name: 'All', kind: 'shared', role: 'reader' },
    ]);

    expect(added.map((u) => u.name)).toEqual(['hall', 'kb-all']);
    const toml = await readFile(path.join(root, 'acadus-kb.toml'), 'utf8');
    expect(toml).toContain(
      `[[upstreams]]\nname = "hall"\nurl = "${server}/kb/hall"\ntoken_env = "${KbServers.tokenEnv(server)}"`,
    );
    // What the CLI itself reads back.
    const listed = await runKb(t.platform.process, {
      executable: BIN as string,
      kbRoot: root,
      args: ['upstreams'],
      cwd: root,
      timeoutMs: 60_000,
    });
    expect(listed.ok).toBe(true);
    expect((listed.json?.['upstreams'] as { name: string }[]).map((u) => u.name)).toEqual([
      'hall',
      'kb-all',
    ]);
    expect((await t.kb.status()).upstreams.map((u) => u.upstream.name)).toEqual(['hall', 'kb-all']);
    expect(await t.kb.needsServerFeatures()).toBe(true);

    await t.kb.unsubscribe(['hall', 'kb-all']);
    expect(KbUpstreams.parse(await readFile(path.join(root, 'acadus-kb.toml'), 'utf8'))).toEqual(
      [],
    );
    expect(await readFile(path.join(root, 'acadus-kb.toml'), 'utf8')).not.toMatch(
      /^\[\[upstreams\]\]/m,
    );
  });

  it('undoes a change that the real parser refuses', async () => {
    const t = await fresh({ ideation: false });
    const root = await t.kb.create();
    const file = path.join(root, 'acadus-kb.toml');
    // An entry acadus-kb does not accept (the name is not a valid layer name), written by hand.
    await writeFile(
      file,
      `${await readFile(file, 'utf8')}\n[[upstreams]]\nname = "Not A Name"\npath = "../x"\n`,
    );
    const before = await readFile(file, 'utf8');

    await expect(
      t.kb.subscribe('https://kb.example.org', [
        { slug: 'hall', name: 'HALL', kind: 'shared', role: 'reader' },
      ]),
    ).rejects.toThrow('was undone');
    expect(await readFile(file, 'utf8')).toBe(before);
  });

  it('lists ideas, reads the trajectory of one and joins it with the project', async () => {
    const t = await fresh();

    const ideas = await t.kb.ideas();
    expect(ideas.map((i) => i.id)).toEqual([t.ideaId]);
    expect(ideas[0]).toMatchObject({
      title: 'Depth helps',
      type: 'hypothesis',
      status: 'draft',
      version: 1,
    });

    const body = await t.kb.ideaTrajectory(t.ideaId);
    expect((body['events'] as { kind: string }[]).map((e) => e.kind)).toEqual(['version']);

    const trajectory = await t.workspace.get(TrajectoryServiceKey).load(t.ideaId);
    expect(trajectory.title).toBe('Depth helps');
    expect(trajectory.currentVersion).toBe(1);
    expect(trajectory.events).toHaveLength(1);
    expect(trajectory.events[0]).toMatchObject({ kind: 'version', version: 1, sides: ['kb'] });
    expect(trajectory.events[0]?.detail).toBe(`${IDEA_STATEMENT} (by tester@example.org)`);
    expect(trajectory.notes).toContain('No grounding yet.');
    expect(trajectory.notes).toContain(
      'The project holds no plan, implementation, experiment, or run for this idea.',
    );

    await expect(t.workspace.get(TrajectoryServiceKey).load('idea-nothing-zzzzzz')).rejects.toThrow(
      'Nothing is known about',
    );
  });

  it('files the feedback of the implementation flow, with the git user when acadus-kb asks who is acting', async () => {
    const t = await fresh();
    const filed = await t.workspace.get(FeedbackServiceKey).file([
      {
        kind: 'ideation-suggest',
        ideaId: t.ideaId,
        type: 'question',
        label: 'Is depth enough?',
        statement: '-0.3 on the error was the best.',
        rationale: 'The implementation found this hard.',
      },
      {
        kind: 'ideation-edit',
        ideaId: t.ideaId,
        type: '',
        label: '',
        statement: 'Deeper models score higher on the held-out set.',
        rationale: 'Changed what we know.',
      },
    ]);

    expect(filed).toHaveLength(2);
    expect(filed[0]?.id).toMatch(/ideation-suggest/);
    expect(filed[1]?.id).toMatch(/ideation-edit/);
    // The proposals wait for a person: the idea is as it was.
    const ideas = await t.kb.ideas();
    expect(ideas[0]).toMatchObject({ version: 1, status: 'draft' });
  });

  it('starts a session about a result, with or without a seed, and estimates a turn for nothing', async () => {
    const t = await fresh();
    const discuss = t.workspace.get(DiscussResultServiceKey);
    const facts = {
      resultId: 'result-depth-wins-aaaaaa',
      outcome: 'supports',
      statement: 'Depth wins',
      tests: `${t.ideaId}@1`,
    };

    const info = await discuss.start(facts);

    expect(info.sessionId).toMatch(/^session-\d{8}-[a-z0-9]{6}$/);
    expect(info.route).toBe(`x/ideation/session/${info.sessionId}`);
    expect(info.seeded).toBe(await t.kb.sessionSeedSupported());
    expect(info.seedText.startsWith('Result result-depth-wins-aaaaaa')).toBe(true);
    const estimate = await discuss.estimate(info.sessionId as string, info.seedText);
    expect(estimate).toBeGreaterThan(0);
    expect(estimate).toBeLessThan(5);
    // The estimate and the start called no model, so no turn was stored.
    const session = await runKb(t.platform.process, {
      executable: BIN as string,
      kbRoot: await t.kb.root(),
      args: ['ideation', 'session', 'show', info.sessionId as string],
      timeoutMs: 60_000,
    });
    expect(session.ok, session.failureMessage()).toBe(true);
  });

  it('records the result of a run, then reads it back for a discussion', async () => {
    const t = await fresh();
    const at = '2026-10-31T10:00:00.001Z';
    await mkdir(path.join(t.root, '.acadus', 'runs'), { recursive: true });
    await writeFile(
      path.join(t.root, '.acadus', 'runs', `${RUN}.json`),
      JSON.stringify({
        schema_version: 2,
        run_id: RUN,
        producer_id: 'train',
        runner: 'acadus-exp',
        state: 'finished',
        state_history: [{ state: 'finished', at }],
        timestamp: at,
        script: 'scripts/train.py',
        inputs: ['data/raw.csv'],
        artifacts: [{ id: 'fig', kind: 'figure', path: 'out/fig.png' }],
        exit_code: 0,
        duration_ms: 8500,
        inputs_hash: `sha256:${'a'.repeat(64)}`,
        outputs_hash: { fig: `sha256:${'b'.repeat(64)}` },
        produced_at_commit: '0123456789abcdef0123456789abcdef01234567',
        produced_at: '2026-10-31T10:00:09.700Z',
        produced_dirty: false,
        in_git: true,
        tests: [{ kb: null, idea: t.ideaId, version: 1 }],
      }),
    );
    const ideation = t.workspace.get(IdeationServiceKey);

    const info = await ideation.recordRunResult({
      runId: RUN,
      outcome: 'Supports',
      statement: '-0.3 on the error, with "quotes" and ünïcode 项目',
    });

    expect(info.message, info.message).toMatch(/^Recorded result-/);
    expect(info.success).toBe(true);
    expect(info.exportFormat).toBe('acadus-run/2');
    expect(info.resultId).toMatch(/^result-/);
    const proposal = JSON.parse(info.acadusKbResult ?? '{}') as {
      status_proposal?: { filed?: boolean; status?: string };
    };
    expect(proposal.status_proposal?.filed).toBe(true);
    // The idea's status is only proposed, never set.
    expect((await t.kb.ideas())[0]).toMatchObject({ status: 'draft' });

    const details = await t.kb.resultDetails(info.resultId as string);
    expect(details?.['outcome']).toBe('supports');
    const seed = await t.workspace
      .get(DiscussResultServiceKey)
      .seedText({ resultId: info.resultId as string });
    expect(seed.startsWith(`Result ${info.resultId} tested ${t.ideaId}@1`)).toBe(true);
    expect(seed).toContain('What it showed: -0.3 on the error');

    const trajectory = await t.workspace.get(TrajectoryServiceKey).load(t.ideaId);
    const result = trajectory.events.find((e) => e.kind === 'result');
    expect(result?.sides).toEqual(['kb']);
    expect(result?.id).toBe(info.resultId);
    const runEvent = trajectory.events.find((e) => e.kind === 'run');
    expect(runEvent?.sides).toEqual(['kb', 'project']);
  });

  it('shows the web UI through the proxy, with the token only on the server side', async () => {
    const t = await fresh({ ideation: false });
    await t.kb.create();

    const server = await t.kb.webServer();
    const proxy = await KbReverseProxy.start({ target: localKbProxyTarget(server) });
    try {
      expect((await fetch(`${server.origin}/healthz`)).status).toBe(200);
      // The server wants its token; the proxy wants its own.
      expect((await fetch(`${server.origin}/api/overview`)).status).toBe(401);
      expect((await fetch(`${proxy.origin}/api/overview`)).status).toBe(403);

      const page = await fetch(`${proxy.origin}/${proxy.sessionToken}/`);
      expect(page.status).toBe(200);
      const html = await page.text();
      expect(html).toContain('<script src="app.js">');
      expect(html).toContain(`/${proxy.sessionToken}/__acadus/bridge.js`);
      expect(html).not.toContain(server.token);

      const overview = await fetch(`${proxy.origin}/${proxy.sessionToken}/api/overview`);
      expect(overview.status).toBe(200);
      const body = (await overview.json()) as { kb: { name: string } };
      expect(body.kb.name).toBe(t.workspace.name);
      expect(JSON.stringify(body)).not.toContain(server.token);
      expect((await fetch(`${proxy.origin}/${proxy.sessionToken}/app.js`)).status).toBe(200);
      expect((await fetch(`${proxy.origin}/${proxy.sessionToken}/api/stream/none`)).status).toBe(
        404,
      );
    } finally {
      await proxy.dispose();
    }

    await t.kb.releaseWebServer();
    expect(server.isAlive).toBe(false);
    await expect(fetch(`${server.origin}/healthz`)).rejects.toThrow();
  });

  it('shares the web server between two services of one knowledge base and stops it with the last', async () => {
    const t = await fresh({ ideation: false });
    await t.kb.create();
    const first = await t.kb.webServer(NO_OPERATION);
    const again = await t.kb.webServer(NO_OPERATION);
    expect(again).toBe(first);
    await t.kb.releaseWebServer();
    expect(first.isAlive).toBe(false);
  });
});
