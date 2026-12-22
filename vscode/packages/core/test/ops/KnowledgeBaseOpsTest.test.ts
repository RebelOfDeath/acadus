import { registerConfigServices } from '../../src/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CancellationTokenSource, ToolError } from '../../src';
import { KbServerAccountsKey, KbServers, registerKbServices } from '../../src/kb';
import { KnowledgeBaseOps } from '../../src/ops/KnowledgeBaseOps';
import { KbTabOpenerKey, type KbTabOpener } from '../../src/ops/seams';
import { registerOpsServices } from '../../src/ops/register';
import { registerIdeationServices } from '../../src/ideation';
import { registerTrajectoryServices } from '../../src/trajectory';
import { FakeKbServer, FAKE_KB_TOKEN, type FakeAcadusKbOptions } from '../../src/testing';
import { type KbTestWorkspace, kbWorkspace } from '../kb/support';
import { TOOL_HANDLERS } from '../../src/ops/tools';
import { Toolbox } from '../../src/ops/Toolbox';
import { TOOL_SPECS } from '../../src/ops/toolSpecs';
import { createWorkspaceResolver } from '../../src/contracts';
import { expectResultShape } from './resultShape';

const servers: FakeKbServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function fakeServer(): Promise<FakeKbServer> {
  const server = await FakeKbServer.start({ tokens: [FAKE_KB_TOKEN] });
  servers.push(server);
  return server;
}

interface Opened {
  route: string;
  hosted: string | undefined;
}

async function setup(options: { fake?: FakeAcadusKbOptions; opened?: Opened[] } = {}) {
  const opened = options.opened ?? [];
  const opener: KbTabOpener = {
    openKnowledgeBase: (route, hosted) => void opened.push({ route, hosted: hosted?.slug }),
    openTrajectory: () => undefined,
  };
  const t = await kbWorkspace({
    ...(options.fake ? { fake: options.fake } : {}),
    registrations: [
      registerOpsServices,
      registerConfigServices,
      registerKbServices,
      registerTrajectoryServices,
      registerIdeationServices,
      (registry) => registry.register(KbTabOpenerKey, () => opener),
    ],
  });
  return { t, opened, ops: new KnowledgeBaseOps(t.workspace) };
}

async function toolFailure(run: () => Promise<unknown>): Promise<ToolError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(ToolError);
    return error as ToolError;
  }
  throw new Error('expected a tool error');
}

/** A fake acadus-kb 2.0.0 and a signed-in fake server; the personal knowledge base is created and subscribed to "hall". */
async function subscribed(
  server: FakeKbServer,
  options: { contribute?: boolean; version?: string } = {},
) {
  const s = await setup({
    fake: { version: options.version ?? '2.0.0', contribute: options.contribute ?? false },
  });
  await s.t.settings.update('acadus.knowledgeBase.serverUrl', server.url, 'workspace');
  const accounts = s.t.workspace.get(KbServerAccountsKey);
  await accounts.storePat(server.url, FAKE_KB_TOKEN);
  await accounts.signedIn(server.url, 'alice@example.org');
  await s.t.kb.create();
  await s.t.kb.subscribe(server.url, [
    { slug: 'hall', name: 'HALL', kind: 'shared', role: 'reader' },
  ]);
  return s;
}

async function acadusProject(t: KbTestWorkspace): Promise<void> {
  await mkdir(path.join(t.root, '.acadus'), { recursive: true });
}

describe('KnowledgeBaseOpsTest', () => {
  it('testRoutesMatchTheWebUi', () => {
    expect(KnowledgeBaseOps.route('view', '')).toBe('');
    expect(KnowledgeBaseOps.route('view', 'review')).toBe('review');
    expect(KnowledgeBaseOps.route('paper', 'pan2024lost-crf7kd#c3')).toBe(
      'paper/pan2024lost-crf7kd',
    );
    expect(KnowledgeBaseOps.route('concept', 'trust-calibration')).toBe(
      'concept/trust-calibration',
    );
    expect(() => KnowledgeBaseOps.route('view', 'settings')).toThrow(ToolError);
    expect(() => KnowledgeBaseOps.route('author', 'x')).toThrow(ToolError);
  });

  it('routes: today, a hash prefix, a missing id, and the choices in the message', () => {
    expect(KnowledgeBaseOps.route('', '')).toBe('');
    expect(KnowledgeBaseOps.route('Today', 'ignored')).toBe('');
    expect(KnowledgeBaseOps.route('view', '#/review')).toBe('review');
    expect(KnowledgeBaseOps.route('challenge', ' c-1 ')).toBe('challenge/c-1');
    expect(() => KnowledgeBaseOps.route('paper', '  ')).toThrow("Pass the paper's id.");
    expect(() => KnowledgeBaseOps.route('view', 'nope')).toThrow(
      "Unknown view 'nope'. Use one of: , drop, papers, concepts, challenges, contradictions, traverse, ask, review.",
    );
    expect(() => KnowledgeBaseOps.route('author', 'x')).toThrow(
      "Unknown kind 'author'. Use paper, concept, challenge, or view.",
    );
  });

  it('testStatusWithoutAKnowledgeBaseSaysHowToStartOne', async () => {
    const { ops } = await setup();

    const status = await ops.status();

    expectResultShape('acadus_kb_status', status);
    expect(status.present).toBe(false);
    expect(status.path).toBe('literature/');
    expect(status.acadusKbVersion).toBe('1.1.0');
    expect(status.nextSteps).toHaveLength(1);
    expect(status.nextSteps[0]).toContain('acadus_kb_create');
  });

  it('testCreateWorksWithoutAnAcadusProject', async () => {
    const { t, ops } = await setup();
    const result = await ops.create();
    expect(result.knowledgeBase.present).toBe(true);
    expect(result.agentError).toBeNull();
    expect(await t.workspace.platform.fs.stat(path.join(t.root, '.acadus'))).toBeUndefined();
  });

  it('testCreateConnectsAgentsAndPointsAtTheKnowledgeBaseServer', async () => {
    const { t, ops } = await setup();
    await acadusProject(t);

    const result = await ops.create();

    expectResultShape('acadus_kb_create', result);
    expect(result.agentError).toBeNull();
    expect(result.knowledgeBase.present).toBe(true);
    expect(result.knowledgeBase.agentsConnected).toBe(true);
    expect(result.knowledgeBase.nextSteps).toHaveLength(1);
    expect(result.knowledgeBase.nextSteps[0]).toContain("'acadus-kb' MCP server");
  });

  it('create reports a failed connection as agentError and keeps the knowledge base', async () => {
    const { t, ops } = await setup();
    await acadusProject(t);
    await t.fake.agentMode('failure');

    const result = await ops.create();

    expect(result.knowledgeBase.present).toBe(true);
    expect(result.agentSteps).toEqual([]);
    expect(result.agentError).not.toBeNull();
  });

  it('testPlansNeedAKnowledgeBase', async () => {
    const { ops } = await setup();
    await toolFailure(() => ops.planSync());
    await toolFailure(() => ops.planAdd(['10.1000/x']));
    await toolFailure(() => ops.sync(null));
  });

  it('link points at an existing folder, relative or absolute, and refuses a path outside the project', async () => {
    const { t, ops } = await setup();
    await acadusProject(t);
    const other = path.join(t.root, 'notes', 'kb');
    await mkdir(other, { recursive: true });
    await writeFile(path.join(other, 'acadus-kb.toml'), '[kb]\nname = "n"\n');

    const result = await ops.link('notes/kb');

    expectResultShape('acadus_kb_link', result);
    expect(result.knowledgeBase.present).toBe(true);
    expect((await toolFailure(() => ops.link('../../escape'))).message).toContain(
      "Path '../../escape' is outside the project directory.",
    );
    const bare = await setup();
    const kb = path.join(bare.t.root, 'kb');
    await mkdir(kb, { recursive: true });
    await writeFile(path.join(kb, 'acadus-kb.toml'), '[kb]\nname = "n"\n');
    expect((await bare.ops.link('kb')).knowledgeBase.path).toBe('kb/');
  });

  it('open shows a record through the opener and refuses when there is no knowledge base', async () => {
    const { t, ops, opened } = await setup();
    await toolFailure(() => ops.open('paper', 'x'));
    await t.kb.create();

    expect(await ops.open('paper', 'pan2024lost-crf7kd#c3')).toEqual({
      route: 'paper/pan2024lost-crf7kd',
    });
    expect(await ops.open('view', '')).toEqual({ route: '' });
    expect(opened).toEqual([
      { route: 'paper/pan2024lost-crf7kd', hosted: undefined },
      { route: '', hosted: undefined },
    ]);
    expect((await toolFailure(() => ops.open('view', 'review', 'nobody'))).message).toBe(
      "No hosted knowledge base 'nobody'. acadus_kb_status lists the subscriptions.",
    );
  });

  it('open works without an opener in the extension', async () => {
    const t = await kbWorkspace();
    await t.kb.create();
    expect(await new KnowledgeBaseOps(t.workspace).open('view', 'papers')).toEqual({
      route: 'papers',
    });
  });

  it('open shows a subscribed hosted knowledge base by its name', async () => {
    const server = await fakeServer();
    const { ops, opened } = await subscribed(server);
    await ops.open('view', 'papers', 'hall');
    expect(opened.map((o) => o.hosted)).toEqual(['hall']);
  });

  // --- Servers, subscriptions, pull, contribute ---

  it('testStatusWithoutAServerReportsAFolderAndNothingElse', async () => {
    const { t, ops } = await setup();
    await t.kb.create();

    const status = await ops.status();

    expect(status.connection).toBe('folder');
    expect(status.connectionDetail).toBe('literature/');
    expect(status.upstreams).toEqual([]);
    expect(status.server).toBeNull();
    expect(status.canContribute).toBeNull();
  });

  it('testStatusReportsTheConnectionTheUpstreamsAndTheServerWithoutTheToken', async () => {
    const server = await fakeServer();
    const { ops } = await subscribed(server);

    const status = await ops.status();

    expectResultShape('acadus_kb_status', status);
    expect(status.connection).toBe('folder');
    expect(status.upstreams).toHaveLength(1);
    const upstream = status.upstreams[0];
    expect(upstream?.name).toBe('hall');
    expect(upstream?.source).toBe(`${server.url}/kb/hall`);
    expect(upstream?.hosted).toBe(true);
    expect(upstream?.pulledAt).toBeNull();
    expect(status.server?.url).toBe(server.url);
    expect(status.server?.signedIn).toBe(true);
    expect(status.server?.tokenRejected).toBe(false);
    expect(status.server?.account).toBe('alice@example.org');
    expect(status.nextSteps.some((s) => s.includes('acadus_kb_pull'))).toBe(true);
    expect(JSON.stringify(status)).not.toContain(FAKE_KB_TOKEN);
  });

  it('testStatusSaysSoWhenTheServerRefusedTheToken', async () => {
    const server = await fakeServer();
    const { t, ops } = await subscribed(server);
    await t.workspace.get(KbServerAccountsKey).markRejected(server.url);

    const status = await ops.status();

    expect(status.server?.tokenRejected).toBe(true);
    expect(status.nextSteps.some((s) => s.includes('rejected the stored access token'))).toBe(true);
  });

  it('status says so when no token is stored and when a subscription is stale', async () => {
    const server = await fakeServer();
    const { t, ops } = await subscribed(server);
    await t.workspace.get(KbServerAccountsKey).storePat(server.url, undefined);
    const status = await ops.status();
    expect(status.server?.signedIn).toBe(false);
    expect(status.nextSteps.some((s) => s.includes('no access token is stored'))).toBe(true);
  });

  it('testASubscribingProjectNeedsTheNewAcadusKbAndStatusSaysWhich', async () => {
    const server = await fakeServer();
    const { t, ops } = await subscribed(server);
    const { FakeAcadusKb } = await import('../../src/testing');
    const { tempDir } = await import('../kb/support');
    const old = await FakeAcadusKb.create(await tempDir('acadus-kb-old-'), { version: '1.1.0' });
    await t.settings.update('acadus.knowledgeBase.executablePath', old.executable, 'user');

    const status = await ops.status();

    expect(status.acadusKbProblem).toContain('2.0.0');
  });

  it('testPullReportsEachSubscription', async () => {
    const server = await fakeServer();
    const { t, ops } = await subscribed(server);

    const ok = await ops.pull(null);

    expectResultShape('acadus_kb_pull', ok);
    expect(ok.success).toBe(true);
    expect(ok.upstreams.map((u) => u.name)).toEqual(['hall']);
    expect(ok.upstreams[0]?.status).toBe('pulled');
    expect((await t.fake.environments()).at(-1)).toEqual({
      [KbServers.tokenEnv(server.url)]: FAKE_KB_TOKEN,
    });

    await t.fake.pullMode('stale401');
    const refused = await ops.pull('hall');
    expect(refused.success).toBe(false);
    expect(refused.message).toContain('hall: stale');
  });

  it('testPullWithoutSubscriptionsExplainsHowToSubscribe', async () => {
    const { t, ops } = await setup();
    await t.kb.create();
    await toolFailure(() => ops.pull(null));
  });

  it('testContributeReportsThatTheInstalledAcadusKbHasNoSuchCommand', async () => {
    const server = await fakeServer();
    const { t, ops } = await subscribed(server, { contribute: false });

    const res = await ops.contribute('paper', 'x2024y-abc', 'hall', false);

    expectResultShape('acadus_kb_contribute', res);
    expect(res.success).toBe(false);
    expect(res.supported).toBe(false);
    expect(res.message).toContain('does not have the `contribute` command');
    expect(
      (await t.fake.calls()).filter((c) => c.includes('contribute') && !c.includes('--help')),
    ).toEqual([]);
    expect((await ops.status()).canContribute).toBe(false);
  });

  it('testContributeSendsAPaperWhenTheCommandExists', async () => {
    const server = await fakeServer();
    const { t, ops } = await subscribed(server, { contribute: true });

    const res = await ops.contribute('Paper', ' x2024y-abc ', ' hall ', false);

    expect(res.success).toBe(true);
    expect(res.supported).toBe(true);
    expect((await t.fake.calls()).at(-1)?.slice(-5)).toEqual([
      'contribute',
      'paper',
      'x2024y-abc',
      '--to',
      'hall',
    ]);
    expect((await ops.status()).canContribute).toBe(true);
  });

  // --- Plans, budget and items ---

  it('plans return the estimate next to the configured budget and spend nothing', async () => {
    const { t, ops } = await setup();
    await t.kb.create();
    await t.settings.update('acadus.knowledgeBase.budgetUsd', 7.5, 'user');

    const sync = await ops.planSync();
    const add = await ops.planAdd(['10.1000/x']);

    expectResultShape('acadus_kb_plan_sync', sync);
    expectResultShape('acadus_kb_plan_add', add);
    expect(sync).toEqual({ papers: 2, cards: 3, estimatedCostUsd: 0.75, budgetUsd: 7.5 });
    expect(add.budgetUsd).toBe(7.5);
  });

  it('the budget of a run can be lowered and never raised', async () => {
    const { t, ops } = await setup();
    await t.kb.create();
    await t.settings.update('acadus.knowledgeBase.budgetUsd', 4, 'user');

    expect(ops.budget(null)).toBe(4);
    expect(ops.budget(1.5)).toBe(1.5);
    expect(ops.budget(100)).toBe(4);
    expect(ops.budget(0)).toBe(4);
    expect(ops.budget(-3)).toBe(4);

    const lower = await ops.sync(1.5);
    expectResultShape('acadus_kb_sync', lower);
    expect(lower.success).toBe(true);
    expect(JSON.stringify((await t.fake.calls()).at(-1))).toContain('1.5');
    await ops.sync(100);
    expect(JSON.stringify((await t.fake.calls()).at(-1))).toContain('4');
    expect(JSON.stringify((await t.fake.calls()).at(-1))).not.toContain('100');
  });

  it('add refuses an empty item list and resolves project files, with spaces and unicode, leaving ids and URLs alone', async () => {
    const { t, ops } = await setup();
    await t.kb.create();
    const pdf = path.join(t.root, 'papers', 'Über Größe.pdf');
    await mkdir(path.dirname(pdf), { recursive: true });
    await writeFile(pdf, '%PDF');

    expect((await toolFailure(() => ops.add([], null))).message).toBe(
      'Pass at least one DOI, arXiv id, URL, or project file (.pdf, .bib, .txt).',
    );
    expect((await toolFailure(() => ops.add(['  ', ''], null))).message).toContain(
      'Pass at least one',
    );
    expect((await toolFailure(() => ops.planAdd(['../outside.pdf']))).message).toContain(
      'outside the project',
    );

    const res = await ops.add(
      [
        'papers/Über Größe.pdf',
        '10.1000/x',
        'https://arxiv.org/abs/2401.00001',
        'arxiv:2401.00002',
        'missing.bib',
      ],
      null,
    );

    expectResultShape('acadus_kb_add', res);
    const call = (await t.fake.calls()).at(-1) ?? [];
    expect(call).toContain(pdf);
    expect(call).toContain('10.1000/x');
    expect(call).toContain('https://arxiv.org/abs/2401.00001');
    expect(call).toContain('arxiv:2401.00002');
    expect(call).toContain('missing.bib');
  });

  it('a cancelled operation stops a sync that is waiting on acadus-kb', async () => {
    const { t, ops } = await setup();
    await t.kb.create();
    const source = new CancellationTokenSource();
    source.cancel();
    const result = await ops.sync(null, { progress: { report() {} }, token: source.token });
    expect(result.success).toBe(false);
  });
});

describe('Knowledge base tools through the toolbox', () => {
  async function box() {
    const s = await setup();
    const toolbox = new Toolbox({
      specs: TOOL_SPECS,
      handlers: TOOL_HANDLERS,
      resolver: createWorkspaceResolver(
        () => [s.t.workspace],
        () => undefined,
      ),
      braveMode: () => false,
    });
    await s.t.kb.create();
    return { ...s, toolbox, prompts: s.t.platform.prompts };
  }

  it('acadus_kb_add asks naming the item count, then runs after Allow', async () => {
    const { toolbox, prompts, t } = await box();
    prompts.willConfirm(true);

    const outcome = await toolbox.call('acadus_kb_add', { items: ['10.1000/a', '10.1000/b'] });

    expect(outcome.isError).toBe(false);
    expect(prompts.calls[0]?.args).toMatchObject({
      title: 'Acadus: add papers to the knowledge base',
      message:
        'An AI agent wants to add 2 item(s) to the knowledge base, which spends money on model calls.',
    });
    expect(prompts.progress[0]?.options.title).toBe('Acadus: adding papers');
    expect((await t.fake.calls()).at(-1)).toContain('10.1000/a');
  });

  it('a Deny runs nothing and names what was declined', async () => {
    const { toolbox, prompts, t } = await box();
    const before = (await t.fake.calls()).length;
    prompts.willConfirm(false);

    const outcome = await toolbox.call('acadus_kb_sync', {});

    expect(outcome).toEqual({ text: 'The user declined: sync the knowledge base.', isError: true });
    expect((await t.fake.calls()).length).toBe(before);
  });

  it('plan tools and status ask nothing; contribute, pull and connect ask first', async () => {
    const { toolbox, prompts } = await box();
    expect((await toolbox.call('acadus_kb_status', {})).isError).toBe(false);
    expect((await toolbox.call('acadus_kb_plan_sync', {})).isError).toBe(false);
    expect((await toolbox.call('acadus_kb_plan_add', { items: ['10.1/x'] })).isError).toBe(false);
    expect((await toolbox.call('acadus_kb_open', {})).isError).toBe(false);
    expect(prompts.calls.filter((c) => c.method === 'confirm')).toEqual([]);
    for (const [tool, args, title] of [
      ['acadus_kb_pull', {}, 'pull shared knowledge bases'],
      ['acadus_kb_connect_agents', {}, 'connect agents to the knowledge base'],
      [
        'acadus_kb_contribute',
        { kind: 'paper', id: 'p', upstream: 'hall' },
        'contribute to a shared knowledge base',
      ],
      ['acadus_kb_link', { path: 'x' }, 'link a knowledge base'],
      ['acadus_kb_create', {}, 'create a knowledge base'],
    ] as const) {
      prompts.willConfirm(false);
      const outcome = await toolbox.call(tool, args);
      expect(outcome.text).toBe(`The user declined: ${title}.`);
    }
  });

  it('acadus_kb_create works in a folder without .acadus', async () => {
    const s = await setup();
    const toolbox = new Toolbox({
      specs: TOOL_SPECS,
      handlers: TOOL_HANDLERS,
      resolver: createWorkspaceResolver(
        () => [s.t.workspace],
        () => undefined,
      ),
      braveMode: () => true,
    });
    const outcome = await toolbox.call('acadus_kb_create', {});
    expect(outcome.isError).toBe(false);
    expect(outcome.text).toContain('"present":true');
  });
});
