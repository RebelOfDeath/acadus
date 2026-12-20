import { execFile } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  CancellationTokenSource,
  ToolError,
  TOOL_SPECS,
  Toolbox,
  createWorkspaceResolver,
  operation,
  registerMigrationServices,
  registerOpsServices,
  registerScaffoldServices,
  registerSkillServices,
  scaffoldProject,
  McpSessionKey,
} from '../../src';
import { FileDocuments, NodeEnvironment, NodeFileSystem, NodeProcessRunner } from '../../src/node';
import { ProjectSetupOps } from '../../src/ops/ProjectSetupOps';
import { projectSetupTools } from '../../src/ops/tools/projectSetup';
import { createAgentTestWorkspace } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { GIT_TEST_ENV, bundledResources } from '../helpers/c7Workspace';
import { expectResultShape } from './resultShape';

const projects = useTempProjects();
const execFileAsync = promisify(execFile);

async function setup(options: { hostile?: boolean; acadus?: boolean } = {}) {
  const project = await projects.create(undefined, { hostileName: options.hostile });
  const fs = new NodeFileSystem();
  const env = new NodeEnvironment({ env: GIT_TEST_ENV });
  const agent = createAgentTestWorkspace({
    root: project.dir,
    defaultEngine: null,
    platform: {
      fs,
      documents: new FileDocuments(fs),
      process: new NodeProcessRunner(env),
      env,
      resources: bundledResources(),
    },
    registrations: [
      registerOpsServices,
      registerScaffoldServices,
      registerMigrationServices,
      registerSkillServices,
    ],
  });
  await agent.platform.settings.update(
    'acadus.agents.roles',
    { 'template-migration': { engine: 'fake', model: '' } },
    'user',
  );
  const session = agent.workspace.get(McpSessionKey);
  const ops = new ProjectSetupOps(agent.workspace, session);
  const scaffold = (template: string) =>
    scaffoldProject(agent.platform, project.dir, 'paper', { paperTemplate: template });
  if (options.acadus !== false) await mkdir(path.join(project.dir, '.acadus'), { recursive: true });
  const read = (rel: string) => readFile(path.join(project.dir, rel), 'utf8');
  const exists = async (rel: string) =>
    (await stat(path.join(project.dir, rel)).catch(() => undefined)) !== undefined;
  return { project, ...agent, session, ops, scaffold, read, exists };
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

const NO_FLAGS = {
  createExampleProducer: false,
  initGit: false,
  appendRequirements: true,
  gitignoreArtifacts: false,
};

describe('AcadusMcpOpsTest (project setup)', () => {
  it('testInitializeDryRunTouchesNothing', async () => {
    const t = await setup({ acadus: false });
    const before = t.platform.state.get('acadus.paperTemplate');
    const report = await t.ops.initialize('paper', 'acm', NO_FLAGS, true);
    expect(report.dryRun).toBe(true);
    expect(
      report.created.some((c) => c.includes('manifest.yaml')),
      report.created.join(),
    ).toBe(true);
    expect(
      report.created.some((c) => c.includes('acmart.cls')),
      report.created.join(),
    ).toBe(true);
    expect(t.platform.state.get('acadus.paperTemplate')).toBe(before);
    expect(await t.exists('.acadus')).toBe(false);
    expect(await t.exists('paper')).toBe(false);
    expect(report.manuscriptRoot).toBe('paper/');
    expect(report.template).toBe('acm');
    expectResultShape('acadus_initialize_project', report);
  });

  it('testUnknownTemplateIsRefusedInsteadOfFallingBackToPlain', async () => {
    const t = await setup({ acadus: false });
    const error = await toolFailure(() => t.ops.initialize('paper', 'nature', NO_FLAGS, true));
    expect(error.message).toContain('Unknown template');
    expect(error.message).toBe(
      "Unknown template 'nature'. Use one of plain, acm, ieee, neurips, icml, iclr, aaai.",
    );
    expect(await t.exists('paper')).toBe(false);
  });

  it('testApplyWithoutPendingMigrationIsRefused', async () => {
    const t = await setup();
    expect((await toolFailure(() => t.ops.applyMigration(true, [], []))).message).toContain(
      'No template migration is pending',
    );
    expect((await toolFailure(() => t.ops.discardMigration())).message).toBe(
      'No template migration is pending.',
    );
    expect((await toolFailure(() => t.ops.installSkill('nope', true))).message).toBe(
      "Unknown skill 'nope'. acadus_list_skills lists them.",
    );
  });

  it('a real initialize writes the project, records the template and a second run only skips', async () => {
    const t = await setup({ acadus: false });
    const first = await t.ops.initialize(' /docs/ ', 'IEEE', NO_FLAGS, false);
    expect(first).toMatchObject({ dryRun: false, manuscriptRoot: 'docs/', template: 'ieee' });
    expect(await t.exists('docs/IEEEtran.cls')).toBe(true);
    expect(await t.exists('.acadus/manifest.yaml')).toBe(true);
    expect(t.platform.state.get('acadus.paperTemplate')).toBe('ieee');
    expect(t.platform.settings.get('acadus.manuscript.root')).toBe('docs/');
    const second = await t.ops.initialize('docs', 'ieee', NO_FLAGS, false);
    expect(second.created).toEqual([]);
    expect(second.skipped.length).toBeGreaterThan(0);
  });

  it('refuses a manuscript root that leaves the project, and an empty one is paper', async () => {
    const t = await setup({ acadus: false });
    expect(
      (await toolFailure(() => t.ops.initialize('../outside', 'plain', NO_FLAGS, true))).message,
    ).toBe('The manuscript root must be a folder inside the project.');
    expect((await t.ops.initialize('  ', 'plain', NO_FLAGS, true)).manuscriptRoot).toBe('paper/');
  });

  it('dry run and real run work in a folder with spaces and non-ASCII characters', async () => {
    const t = await setup({ hostile: true, acadus: false });
    const dry = await t.ops.initialize('paper', 'plain', NO_FLAGS, true);
    expect(dry.created.length).toBeGreaterThan(0);
    expect(await t.exists('paper')).toBe(false);
    await t.ops.initialize('paper', 'plain', NO_FLAGS, false);
    expect(await t.exists('paper/main.tex')).toBe(true);
  });

  it('lists the templates with the current one marked, in the Kotlin order', async () => {
    const t = await setup();
    await t.scaffold('acm');
    const list = await t.ops.templates();
    expect(list.templates.map((x) => x.id)).toEqual([
      'plain',
      'acm',
      'ieee',
      'neurips',
      'icml',
      'iclr',
      'aaai',
    ]);
    expect(list.templates.filter((x) => x.current).map((x) => x.id)).toEqual(['acm']);
    expect(list.templates[1]?.manuscriptFiles).toContain('acmart.cls');
    expectResultShape('acadus_list_templates', list);
  });

  it('lists skills, installs and removes one, and refuses an unknown id', async () => {
    const t = await setup();
    const before = await t.ops.skills();
    expect(before.skills[0]).toMatchObject({ id: 'latex-advice', installed: false });
    expectResultShape('acadus_list_skills', before);
    const installed = await t.ops.installSkill('latex-advice', true);
    expect(installed.skills[0]?.installed).toBe(true);
    expect(await t.exists('.claude/skills/latex-advice/SKILL.md')).toBe(true);
    expectResultShape('acadus_install_skill', installed);
    const removed = await t.ops.installSkill('latex-advice', false);
    expect(removed.skills[0]?.installed).toBe(false);
    expect(await t.exists('.claude/skills/latex-advice/SKILL.md')).toBe(false);
  });
});

describe('AcadusMcpOpsTest (template migration)', () => {
  it('prepare parks the migration and lists its changes, and discard leaves the manuscript byte-identical', async () => {
    const t = await setup();
    await t.scaffold('acm');
    const mainTex = await t.read('paper/main.tex');
    t.fake.behavior = (job, handle) => {
      appendFileSync(path.join(job.workspace as string, 'main.tex'), '\n% reconciled\n');
      handle.complete({ status: 'succeeded', text: 'Changed the preamble.' });
    };
    const proposal = await t.ops.prepareMigration('ieee', false);
    expect(proposal).toMatchObject({
      from: 'acm',
      to: 'ieee',
      claudeSummary: 'Changed the preamble.',
    });
    expectResultShape('acadus_prepare_template_migration', proposal);
    const infra = proposal.infrastructureChanges.map((c) => `${c.change}:${c.path}`);
    expect(infra).toContain('added:IEEEtran.cls');
    expect(infra).toContain('removed:acmart.cls');
    expect(proposal.contentChanges.map((c) => c.path)).toEqual(['main.tex']);
    const added = proposal.infrastructureChanges.find((c) => c.path === 'IEEEtran.cls');
    expect(added).toEqual({
      path: 'IEEEtran.cls',
      change: 'added',
      currentFile: null,
      proposedFile: '.acadus/migration-shadow/manuscript/IEEEtran.cls',
    });
    const content = proposal.contentChanges[0];
    expect(content).toMatchObject({
      change: 'modified',
      currentFile: 'paper/main.tex',
      proposedFile: '.acadus/migration-shadow/manuscript/main.tex',
    });
    expect(t.session.migration?.to.id).toBe('ieee');
    expect(await t.read('paper/main.tex')).toBe(mainTex);

    const outcome = await t.ops.discardMigration();
    expect(outcome).toEqual({ applied: false, template: 'acm', acceptedFiles: [], keptFiles: [] });
    expectResultShape('acadus_discard_template_migration', outcome);
    expect(t.session.migration).toBeUndefined();
    expect(await t.exists('.acadus/migration-shadow')).toBe(false);
    expect(await t.read('paper/main.tex')).toBe(mainTex);
    expect(await t.exists('paper/acmart.cls')).toBe(true);
  });

  it('apply takes the infrastructure files always and the content files by acceptAll, acceptPaths and rejectPaths', async () => {
    const t = await setup();
    await t.scaffold('acm');
    await mkdir(path.join(t.project.dir, 'paper/sections'), { recursive: true });
    await writeFile(path.join(t.project.dir, 'paper/sections/intro.tex'), 'intro');
    t.fake.behavior = (job, handle) => {
      appendFileSync(path.join(job.workspace as string, 'main.tex'), '\n% reconciled\n');
      appendFileSync(path.join(job.workspace as string, 'sections/intro.tex'), ' more');
      handle.complete({ status: 'succeeded', text: 'ok' });
    };
    const original = await t.read('paper/main.tex');
    await t.ops.prepareMigration('ieee', false);
    const outcome = await t.ops.applyMigration(true, [], ['sections/intro.tex']);
    expect(outcome).toMatchObject({
      applied: true,
      template: 'ieee',
      acceptedFiles: ['main.tex'],
      keptFiles: ['sections/intro.tex'],
    });
    expectResultShape('acadus_apply_template_migration', outcome);
    expect(await t.read('paper/main.tex')).toBe(`${original}\n% reconciled\n`);
    expect(await t.read('paper/sections/intro.tex')).toBe('intro');
    expect(await t.exists('paper/IEEEtran.cls')).toBe(true);
    expect(await t.exists('paper/acmart.cls')).toBe(false);
    expect(t.session.migration).toBeUndefined();
    expect(t.platform.state.get('acadus.paperTemplate')).toBe('ieee');
  });

  it('acceptAll false takes only the listed paths, and an unknown path is refused with the valid ones', async () => {
    const t = await setup();
    await t.scaffold('acm');
    await writeFile(path.join(t.project.dir, 'paper/extra.tex'), 'extra');
    t.fake.behavior = (job, handle) => {
      appendFileSync(path.join(job.workspace as string, 'main.tex'), '\n% reconciled\n');
      appendFileSync(path.join(job.workspace as string, 'extra.tex'), ' more');
      handle.complete({ status: 'succeeded', text: 'ok' });
    };
    await t.ops.prepareMigration('ieee', false);
    const error = await toolFailure(() => t.ops.applyMigration(false, ['nope.tex'], []));
    expect(error.message).toBe(
      "'nope.tex' is not one of the migration's content changes: extra.tex, main.tex",
    );
    expect(t.session.migration).toBeDefined();
    const outcome = await t.ops.applyMigration(false, ['extra.tex'], []);
    expect(outcome.acceptedFiles).toEqual(['extra.tex']);
    expect(outcome.keptFiles).toEqual(['main.tex']);
    expect(await t.read('paper/extra.tex')).toBe('extra more');
  });

  it('refuses the same template, a second pending migration, and an unknown template', async () => {
    const t = await setup();
    await t.scaffold('acm');
    expect((await toolFailure(() => t.ops.prepareMigration('acm', false))).message).toBe(
      'The manuscript already uses the ACM (acmart, sigconf) template.',
    );
    expect((await toolFailure(() => t.ops.prepareMigration('nature', false))).message).toContain(
      "Unknown template 'nature'. Use one of plain, acm",
    );
    await t.ops.prepareMigration('ieee', false);
    expect((await toolFailure(() => t.ops.prepareMigration('icml', false))).message).toBe(
      'A migration to ieee is already pending; apply or discard it first.',
    );
  });

  it('refuses a project without .acadus/ and points at acadus_initialize_project', async () => {
    const t = await setup({ acadus: false });
    expect((await toolFailure(() => t.ops.prepareMigration('ieee', false))).message).toContain(
      'acadus_initialize_project',
    );
  });

  it('refuses uncommitted changes unless allowUncommittedChanges, and the manuscript stays as it was', async () => {
    const t = await setup();
    await t.scaffold('acm');
    await execFileAsync('git', ['init', '-q'], { cwd: t.project.dir, env: GIT_TEST_ENV });
    const error = await toolFailure(() => t.ops.prepareMigration('ieee', false));
    expect(error.message).toMatch(
      /^There are \d+ uncommitted change\(s\)\. Applying a migration overwrites manuscript files/,
    );
    expect(t.session.migration).toBeUndefined();
    const proposal = await t.ops.prepareMigration('ieee', true);
    expect(proposal.to).toBe('ieee');
  });

  it('wraps a failed preparation and keeps nothing pending', async () => {
    const t = await setup();
    // no manuscript folder: the copy fails
    const error = await toolFailure(() => t.ops.prepareMigration('ieee', false));
    expect(error.message).toMatch(/^Template migration failed: /);
    expect(t.session.migration).toBeUndefined();
  });

  it('reports a cancelled agent job in the summary instead of failing the preparation', async () => {
    const t = await setup();
    await t.scaffold('acm');
    t.fake.hang();
    const source = new CancellationTokenSource();
    const pending = t.ops.prepareMigration('ieee', false, operation({ token: source.token }));
    setTimeout(() => source.cancel(), 20);
    // the agent job ends as cancelled and the summary says so; the migration itself is still prepared
    const proposal = await pending;
    expect(proposal.claudeSummary).toContain('cancelled');
  });
});

describe('Toolbox: project setup tools', () => {
  async function boxed(options: { acadus?: boolean } = {}) {
    const t = await setup(options);
    const toolbox = new Toolbox({
      specs: TOOL_SPECS,
      handlers: projectSetupTools,
      resolver: createWorkspaceResolver(
        () => [t.workspace],
        () => undefined,
      ),
      braveMode: () => false,
    });
    return { ...t, toolbox };
  }

  it('asks before preparing a migration and runs nothing when denied', async () => {
    const t = await boxed();
    await t.scaffold('acm');
    t.platform.prompts.willConfirm(false);
    const outcome = await t.toolbox.call('acadus_prepare_template_migration', {
      toTemplate: 'ieee',
    });
    expect(outcome).toEqual({ text: 'The user declined: change paper template.', isError: true });
    expect(t.fake.submitted).toHaveLength(0);
    expect(t.session.migration).toBeUndefined();
    expect(t.platform.prompts.calls[0]?.args).toMatchObject({
      message:
        "An AI agent wants to migrate the manuscript to the 'ieee' template using Claude Code.",
    });
  });

  it('runs the migration after Allow, under a progress display', async () => {
    const t = await boxed();
    await t.scaffold('acm');
    t.platform.prompts.willConfirm(true);
    const outcome = await t.toolbox.call('acadus_prepare_template_migration', {
      toTemplate: 'ieee',
    });
    expect(outcome.isError).toBe(false);
    expectResultShape('acadus_prepare_template_migration', JSON.parse(outcome.text));
    expect(t.platform.prompts.progress[0]?.options.title).toBe(
      'Acadus: preparing template migration',
    );
    expect(t.session.migration?.to.id).toBe('ieee');
  });

  it('says the project is not an Acadus project before it asks anything (AGT-21)', async () => {
    const t = await boxed({ acadus: false });
    const outcome = await t.toolbox.call('acadus_prepare_template_migration', {
      toTemplate: 'ieee',
    });
    expect(outcome).toEqual({
      text: 'This project is not an Acadus project yet (no .acadus/ directory). Call acadus_initialize_project first.',
      isError: true,
    });
    expect(t.platform.prompts.calls).toHaveLength(0);
  });

  it('applies the defaults of the Kotlin signature (plain template, paper folder, requirements appended)', async () => {
    const t = await boxed({ acadus: false });
    const outcome = await t.toolbox.call('acadus_initialize_project', { dryRun: true });
    expect(JSON.parse(outcome.text)).toMatchObject({
      manuscriptRoot: 'paper/',
      template: 'plain',
      dryRun: true,
    });
    expect(await t.exists('requirements.txt')).toBe(false);
    const apply = await t.toolbox.call('acadus_apply_template_migration', {});
    expect(apply.isError).toBe(true);
    expect(apply.text).toContain('No template migration is pending');
  });
});
