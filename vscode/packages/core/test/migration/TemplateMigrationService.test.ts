import { execFile } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  CancellationTokenSource,
  type ManuscriptLatex,
  ManuscriptLatexKey,
  operation,
  paperTemplateFromId,
  PLAIN_TEMPLATE,
  ProjectScaffolder,
  ProjectScaffolderKey,
  registerMigrationServices,
  scaffoldProject,
  TemplateMigrationService,
  TemplateMigrationServiceKey,
  type ServiceRegistration,
} from '../../src';
import { FileDocuments, NodeEnvironment, NodeFileSystem, NodeProcessRunner } from '../../src/node';
import { createAgentTestWorkspace, sourceResources } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { bundledResources, GIT_TEST_ENV } from '../helpers/c7Workspace';

const projects = useTempProjects();
const execFileAsync = promisify(execFile);

const ACM = paperTemplateFromId('acm');
const IEEE = paperTemplateFromId('ieee');
const ICML = paperTemplateFromId('icml');
const NEURIPS = paperTemplateFromId('neurips');
const AAAI = paperTemplateFromId('aaai');

async function setup(options: { registrations?: ServiceRegistration[] } = {}) {
  const project = await projects.create();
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
    registrations: [registerMigrationServices, ...(options.registrations ?? [])],
  });
  await agent.platform.settings.update(
    'acadus.agents.roles',
    { 'template-migration': { engine: 'fake', model: '' } },
    'user',
  );
  const service = agent.workspace.get(TemplateMigrationServiceKey);
  const scaffold = async (template: string): Promise<void> => {
    await scaffoldProject(agent.platform, project.dir, 'paper', { paperTemplate: template });
  };
  const read = (rel: string): Promise<string> => readFile(path.join(project.dir, rel), 'utf8');
  const exists = async (rel: string): Promise<boolean> =>
    (await stat(path.join(project.dir, rel)).catch(() => undefined)) !== undefined;
  return { project, ...agent, service, scaffold, read, exists };
}

const git = (cwd: string, ...args: string[]) =>
  execFileAsync('git', args, { cwd, env: GIT_TEST_ENV });

describe('TemplateMigrationService git status', () => {
  it('a folder without a repository is treated as clean', async () => {
    const t = await setup();
    expect(await t.service.checkGitStatus(t.project.dir)).toEqual({
      isRepo: false,
      isClean: true,
      changedFiles: [],
    });
  });

  it('detects uncommitted changes', async () => {
    const t = await setup();
    await git(t.project.dir, 'init', '-q');
    await writeFile(path.join(t.project.dir, 'untracked.txt'), 'hello');
    const status = await t.service.checkGitStatus(t.project.dir);
    expect(status.isRepo).toBe(true);
    expect(status.isClean).toBe(false);
    expect(status.changedFiles).toHaveLength(1);
    expect(status.changedFiles[0]).toContain('untracked.txt');
  });

  it('is clean after a commit', async () => {
    const t = await setup();
    await git(t.project.dir, 'init', '-q');
    await writeFile(path.join(t.project.dir, 'file.txt'), 'hello');
    await git(t.project.dir, 'add', '.');
    await git(
      t.project.dir,
      '-c',
      'user.email=t@example.com',
      '-c',
      'user.name=T',
      'commit',
      '-q',
      '-m',
      'init',
    );
    expect(await t.service.checkGitStatus(t.project.dir)).toEqual({
      isRepo: true,
      isClean: true,
      changedFiles: [],
    });
  });

  it('git missing from PATH counts as no repository', async () => {
    const project = await projects.create();
    await mkdir(path.join(project.dir, '.git'));
    const env = new NodeEnvironment({ env: { PATH: '' } });
    const t = createAgentTestWorkspace({
      root: project.dir,
      platform: { fs: new NodeFileSystem(), process: new NodeProcessRunner(env), env },
      defaultEngine: null,
      registrations: [registerMigrationServices],
    });
    expect(await t.workspace.get(TemplateMigrationServiceKey).checkGitStatus(project.dir)).toEqual({
      isRepo: false,
      isClean: true,
      changedFiles: [],
    });
  });
});

describe('prepareMigration', () => {
  it('testPrepareMigrationSwapsInfraFilesAndNeverTouchesRealManuscript', async () => {
    const t = await setup();
    await t.scaffold('acm');
    const mainTex = path.join(t.project.dir, 'paper/main.tex');
    const realContent = (await readFile(mainTex, 'utf8')).replace(
      'Your Paper Title',
      'A Totally Real Contribution',
    );
    await writeFile(mainTex, realContent);

    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    // The old template's infra files are gone from the shadow copy, the new template's are present.
    expect(await t.exists('.acadus/migration-shadow/manuscript/acmart.cls')).toBe(false);
    expect(await t.exists('.acadus/migration-shadow/manuscript/ACM-Reference-Format.bst')).toBe(
      false,
    );
    expect(await t.exists('.acadus/migration-shadow/manuscript/IEEEtran.cls')).toBe(true);
    expect(await t.exists('.acadus/migration-shadow/manuscript/IEEEtran.bst')).toBe(true);
    // references.bib is a content file, present whichever template it came from.
    expect(await t.exists('.acadus/migration-shadow/manuscript/references.bib')).toBe(true);
    expect(preview.shadowManuscriptDir).toBe(
      path.join(t.project.dir, '.acadus/migration-shadow/manuscript'),
    );
    expect(preview.realManuscriptDir).toBe(path.join(t.project.dir, 'paper'));

    // The real manuscript is never touched by a preview.
    expect(await t.exists('paper/acmart.cls')).toBe(true);
    expect(await t.exists('paper/IEEEtran.cls')).toBe(false);
    expect(await readFile(mainTex, 'utf8')).toBe(realContent);

    await t.service.discardMigration(preview);
    expect(await t.exists('.acadus/migration-shadow')).toBe(false);
  });

  it('swaps ICML for NeurIPS: removes five files, adds two, keeps references.bib', async () => {
    const t = await setup();
    await t.scaffold('icml');
    const bib = await t.read('paper/references.bib');
    await writeFile(path.join(t.project.dir, 'paper/references.bib'), `${bib}\n% mine\n`);
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ICML, NEURIPS);
    const shadow = await readdir(preview.shadowManuscriptDir);
    for (const gone of [
      'icml2026.sty',
      'icml2026.bst',
      'algorithm.sty',
      'algorithmic.sty',
      'fancyhdr.sty',
    ]) {
      expect(shadow, gone).not.toContain(gone);
    }
    expect(shadow).toEqual(expect.arrayContaining(['neurips_2026.sty', 'checklist.tex']));
    expect(await readFile(path.join(preview.shadowManuscriptDir, 'references.bib'), 'utf8')).toBe(
      `${bib}\n% mine\n`,
    );
    expect(preview.changes.map((c) => `${c.kind}:${c.path}`)).toEqual([
      'removed:algorithm.sty',
      'removed:algorithmic.sty',
      'added:checklist.tex',
      'removed:fancyhdr.sty',
      'removed:icml2026.bst',
      'removed:icml2026.sty',
      'added:neurips_2026.sty',
    ]);
  });

  it('copies the whole manuscript folder including sub-folders, and deletes an earlier preview first', async () => {
    const t = await setup();
    await t.scaffold('acm');
    await mkdir(path.join(t.project.dir, 'paper/sections'), { recursive: true });
    await writeFile(path.join(t.project.dir, 'paper/sections/intro.tex'), 'intro');
    await mkdir(path.join(t.project.dir, '.acadus/migration-shadow/stale'), { recursive: true });
    await writeFile(path.join(t.project.dir, '.acadus/migration-shadow/stale/old.txt'), 'old');
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    expect(
      await readFile(path.join(preview.shadowManuscriptDir, 'sections/intro.tex'), 'utf8'),
    ).toBe('intro');
    expect(await t.exists('.acadus/migration-shadow/stale')).toBe(false);
  });

  it('adds the shadow folder to .gitignore (self-healing) once', async () => {
    const t = await setup();
    await t.scaffold('acm');
    await writeFile(path.join(t.project.dir, '.gitignore'), 'node_modules/\n');
    await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    expect(await t.read('.gitignore')).toBe('node_modules/\n\n.acadus/migration-shadow/\n');
  });

  it('reports the progress texts in order', async () => {
    const t = await setup();
    await t.scaffold('acm');
    const messages: (string | undefined)[] = [];
    await t.service.prepareMigration(
      t.project.dir,
      'paper',
      ACM,
      IEEE,
      operation({ progress: { report: (s) => messages.push(s.message) } }),
    );
    expect(messages).toEqual([
      'Copying manuscript...',
      'Swapping ACM (acmart, sigconf) files for IEEE (IEEEtran, conference)...',
      'Asking Claude Code to reconcile main.tex for IEEE (IEEEtran, conference)...',
      'Compiling migrated manuscript...',
    ]);
  });

  it('rejects when the manuscript folder is missing and leaves no preview behind that matters', async () => {
    const t = await setup();
    await expect(t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE)).rejects.toThrow();
    expect(await t.exists('paper')).toBe(false);
  });

  it('works in a project folder with spaces and non-ASCII characters', async () => {
    const hostile = await projects.create(undefined, { hostileName: true });
    const env = createAgentTestWorkspace({
      root: hostile.dir,
      defaultEngine: null,
      platform: {
        fs: new NodeFileSystem(),
        process: new NodeProcessRunner(new NodeEnvironment({ env: GIT_TEST_ENV })),
      },
      registrations: [registerMigrationServices],
    });
    await scaffoldProject({ ...env.platform, resources: sourceResources() }, hostile.dir, 'paper', {
      paperTemplate: 'acm',
    });
    const preview = await env.workspace
      .get(TemplateMigrationServiceKey)
      .prepareMigration(hostile.dir, 'paper', ACM, PLAIN_TEMPLATE);
    expect(preview.claudeSummary).toContain('plain template');
  });

  describe('the reconcile job (AGT-16)', () => {
    it('testTemplateMigrationSubmitsAnEditWorkspaceJobOnTheShadowCopy', async () => {
      const t = await setup();
      t.fake.behavior = (job, handle) => {
        appendFileSync(
          path.join(job.workspace as string, 'main.tex'),
          '\n% reconciled by the agent\n',
        );
        handle.complete({ status: 'succeeded', text: 'Changed the preamble.' });
      };
      await t.scaffold('acm');

      const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
      expect(preview.claudeSummary).toBe('Changed the preamble.');
      expect(t.fake.submitted).toHaveLength(1);
      const job = t.fake.lastJob!;
      expect(job.role).toBe('template-migration');
      expect(job.kind).toBe('agentic');
      expect(job.permissions?.profile).toBe('edit-workspace');
      expect(job.workspace).toBe(preview.shadowManuscriptDir);
      expect(job.limits?.timeoutMs).toBe(300_000);
      expect(job.executable ?? null).toBeNull(); // the engine reads its own program setting
      expect(job.promptTemplate).toEqual({ id: 'template-migration.reconcile', version: 1 });
      expect(
        job.prompt.startsWith(
          'This LaTeX manuscript is being migrated to the IEEE (IEEEtran, conference) template.\n',
        ),
      ).toBe(true);
      // The new venue's rules and reference skeleton are in the prompt, as the template asks.
      expect(job.prompt).toContain(await sourceResources().readText('templates/ieee/SKILL.md'));
      expect(job.prompt).toContain(await sourceResources().readText('templates/ieee/main.tex'));

      const candidates = await t.service.contentCandidates(preview);
      expect(
        candidates.some(
          (c) => c.path === 'main.tex' && c.incomingContent?.includes('% reconciled by the agent'),
        ),
      ).toBe(true);
      // The real manuscript is untouched.
      expect(await t.read('paper/main.tex')).not.toContain('% reconciled by the agent');
      await t.service.discardMigration(preview);
    });

    it('writes the job record: role template-migration, workspace the shadow folder, no prompt', async () => {
      const t = await setup();
      await t.scaffold('acm');
      t.fake.reply('ok');
      const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
      expect(preview.claudeSummary).toBe('ok');
      const dir = path.join(t.project.dir, '.acadus/agent-jobs');
      const names = (await readdir(dir)).filter(
        (n) => n.endsWith('.json') && n.startsWith('template-migration-'),
      );
      expect(names).toHaveLength(1);
      const text = await readFile(path.join(dir, names[0] as string), 'utf8');
      expect(JSON.parse(text)).toMatchObject({
        role: 'template-migration',
        kind: 'agentic',
        workspace: preview.shadowManuscriptDir,
        permissionProfile: 'edit-workspace',
        promptTemplateId: 'template-migration.reconcile',
      });
      expect(text).not.toContain('This LaTeX manuscript');
    });

    it('testTemplateMigrationReportsHowTheAgentEnded', async () => {
      const t = await setup();
      await t.scaffold('acm');
      t.fake.behavior = (_job, handle) => handle.complete({ status: 'timed_out', text: '' });
      expect(
        (await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE)).claudeSummary,
      ).toBe(
        'Claude Code timed out after 300000ms — main.tex may be partially reconciled. Review the diff carefully.',
      );
      t.fake.fail('no login');
      expect(
        (await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE)).claudeSummary,
      ).toBe('Claude Code did not finish: no login');
      t.fake.behavior = (_job, handle) => handle.complete({ status: 'succeeded', text: '  ' });
      expect(
        (await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE)).claudeSummary,
      ).toBe('Claude Code finished with no summary text.');
      t.fake.behavior = (_job, handle) => handle.complete({ status: 'cancelled', text: '' });
      expect(
        (await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE)).claudeSummary,
      ).toBe(
        'Claude Code was cancelled — main.tex may be partially reconciled. Review the diff carefully.',
      );
    });

    it('an invalid output counts as not finished', async () => {
      const t = await setup();
      await t.scaffold('acm');
      t.fake.behavior = (_job, handle) =>
        handle.complete({ status: 'invalid_output', text: 'x', error: 'bad shape' });
      expect(
        (await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE)).claudeSummary,
      ).toBe('Claude Code did not finish: bad shape');
    });

    it('a plain target runs no job and says nothing needs reconciling', async () => {
      const t = await setup();
      await t.scaffold('acm');
      const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, PLAIN_TEMPLATE);
      expect(preview.claudeSummary).toBe(
        'Target is the plain template (no venue conventions) — nothing for Claude Code to reconcile.',
      );
      expect(t.fake.submitted).toEqual([]);
      expect(await readdir(preview.shadowManuscriptDir)).not.toContain('acmart.cls');
    });

    it('cancelling the operation ends the job and the summary says so', async () => {
      const t = await setup();
      await t.scaffold('acm');
      t.fake.hang();
      const source = new CancellationTokenSource();
      const pending = t.service.prepareMigration(
        t.project.dir,
        'paper',
        ACM,
        IEEE,
        operation({ token: source.token }),
      );
      await new Promise((resolve) => setTimeout(resolve, 100));
      source.cancel();
      const preview = await pending;
      expect(preview.claudeSummary).toBe(
        'Claude Code was cancelled — main.tex may be partially reconciled. Review the diff carefully.',
      );
    });
  });

  describe('the compile check', () => {
    const latex =
      (
        compile: ManuscriptLatex['compile'],
        extra: Partial<ManuscriptLatex> = {},
      ): ServiceRegistration =>
      (registry) =>
        registry.register(ManuscriptLatexKey, () => ({
          findRootDocument: async () => undefined,
          resolveIncludedFiles: async () => [],
          compile,
          ...extra,
        }));

    it('compiles main.tex in the shadow folder and reports success', async () => {
      const calls: { root: string; dir: string }[] = [];
      const t = await setup({
        registrations: [
          latex(async (root, dir) => (calls.push({ root, dir }), { success: true, errors: [] })),
        ],
      });
      await t.scaffold('acm');
      const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
      expect(preview.compileSucceeded).toBe(true);
      expect(preview.compileErrorSummary).toBeNull();
      expect(calls).toEqual([{ root: 'main.tex', dir: preview.shadowManuscriptDir }]);
    });

    it('reports the first error message of a failed compile', async () => {
      const t = await setup({
        registrations: [
          latex(async () => ({
            success: false,
            errors: [{ message: 'Undefined control sequence' }, { message: 'second' }],
          })),
        ],
      });
      await t.scaffold('acm');
      const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
      expect(preview.compileSucceeded).toBe(false);
      expect(preview.compileErrorSummary).toBe('Undefined control sequence');
    });

    it('a compile that throws, and no LaTeX engine at all, count as a failed compile without a message', async () => {
      const throwing = await setup({
        registrations: [
          latex(async () => {
            throw new Error('latexmk missing');
          }),
        ],
      });
      await throwing.scaffold('acm');
      const preview = await throwing.service.prepareMigration(
        throwing.project.dir,
        'paper',
        ACM,
        IEEE,
      );
      expect(preview.compileSucceeded).toBe(false);
      expect(preview.compileErrorSummary).toBeNull();
      const none = await setup();
      await none.scaffold('acm');
      const second = await none.service.prepareMigration(none.project.dir, 'paper', ACM, IEEE);
      expect(second.compileSucceeded).toBe(false);
    });

    it('the diff is taken before the compile, so build files it leaves are not changes', async () => {
      const t = await setup({
        registrations: [
          latex(async (_root, dir) => {
            await writeFile(path.join(dir, 'main.aux'), 'aux');
            await writeFile(path.join(dir, 'main.pdf'), 'pdf');
            return { success: true, errors: [] };
          }),
        ],
      });
      await t.scaffold('acm');
      const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
      expect(preview.changes.map((c) => c.path)).not.toContain('main.aux');
      expect(preview.changes.map((c) => c.path)).not.toContain('main.pdf');
    });
  });
});

describe('applyPartial and discard', () => {
  it('testApplyPartialAppliesInfraChangesAutomaticallyAndPersistsTemplate', async () => {
    const t = await setup();
    await t.scaffold('plain');
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', PLAIN_TEMPLATE, ACM);
    // The engine only said "ok", so main.tex is untouched: nothing for the review, only the infra swap.
    expect(await t.service.contentCandidates(preview)).toEqual([]);
    expect(t.service.infraChanges(preview)).toHaveLength(2);
    expect(preview.changes.map((c) => `${c.kind}:${c.path}`)).toEqual([
      'added:ACM-Reference-Format.bst',
      'added:acmart.cls',
    ]);

    await t.service.applyPartial(t.project.dir, preview, new Map(), ACM);

    expect(await t.exists('paper/acmart.cls')).toBe(true);
    expect(await t.exists('paper/ACM-Reference-Format.bst')).toBe(true);
    expect(await t.exists('paper/main.tex')).toBe(true);
    expect(await t.exists('.acadus/migration-shadow')).toBe(false);
    expect(t.platform.state.get('acadus.paperTemplate')).toBe('acm');
  });

  it('testApplyPartialSwapsStyleSkillAndClaudeMdSnippet', async () => {
    const t = await setup();
    await t.scaffold('acm');
    expect(await t.exists('.claude/skills/style-acm/SKILL.md')).toBe(true);
    expect(await t.read('CLAUDE.md')).toContain('ACM manuscript style');
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    await t.service.applyPartial(t.project.dir, preview, {}, IEEE);
    expect(await t.exists('.claude/skills/style-acm')).toBe(false);
    expect(await t.exists('.claude/skills/style-ieee/SKILL.md')).toBe(true);
    const claudeMd = await t.read('CLAUDE.md');
    expect(claudeMd).not.toContain('ACM manuscript style');
    expect(claudeMd).toContain('IEEE manuscript style');
    expect(claudeMd.startsWith('## Acadus\n')).toBe(true);
    expect(claudeMd.endsWith('\n')).toBe(true);
  });

  it('testMigrationCleansUpEvenWhenFromTemplateIsStale', async () => {
    const t = await setup();
    await t.scaffold('acm');
    // The recorded "from" is wrong: it claims plain although ACM's files are on disk.
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', PLAIN_TEMPLATE, IEEE);
    expect(await t.exists('.acadus/migration-shadow/manuscript/acmart.cls')).toBe(false);
    expect(await t.exists('.acadus/migration-shadow/manuscript/IEEEtran.cls')).toBe(true);
    await t.service.applyPartial(t.project.dir, preview, new Map(), IEEE);
    expect(await t.exists('.claude/skills/style-acm')).toBe(false);
    expect(await t.exists('.claude/skills/style-ieee/SKILL.md')).toBe(true);
    const claudeMd = await t.read('CLAUDE.md');
    expect(claudeMd).not.toContain('ACM manuscript style');
    expect(claudeMd).toContain('IEEE manuscript style');
    expect(await t.exists('paper/acmart.cls')).toBe(false);
  });

  it('migrating ICML to AAAI with a wrongly recorded plain template cleans up the ICML paragraph', async () => {
    const t = await setup();
    await t.scaffold('icml');
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', PLAIN_TEMPLATE, AAAI);
    await t.service.applyPartial(t.project.dir, preview, new Map(), AAAI);
    expect(await t.exists('.claude/skills/style-icml')).toBe(false);
    expect(await t.exists('.claude/skills/style-aaai/SKILL.md')).toBe(true);
    const claudeMd = await t.read('CLAUDE.md');
    expect(claudeMd).not.toContain('ICML manuscript style');
    expect(claudeMd).toContain('AAAI manuscript style');
  });

  it('testSectionFileChangeIsReviewedNotAutoApplied', async () => {
    const t = await setup();
    await t.scaffold('acm');
    await mkdir(path.join(t.project.dir, 'paper/sections'), { recursive: true });
    const sectionFile = path.join(t.project.dir, 'paper/sections/intro.tex');
    await writeFile(sectionFile, '\\section{Introduction}\nOriginal intro text.\n');
    const mainTex = path.join(t.project.dir, 'paper/main.tex');
    await writeFile(
      mainTex,
      (await readFile(mainTex, 'utf8')).replace(
        '\\end{document}',
        '\\input{sections/intro}\n\\end{document}',
      ),
    );
    // The agent "reconciles" main.tex and a section it follows with \input.
    t.fake.behavior = (job, handle) => {
      const dir = job.workspace as string;
      appendFileSync(path.join(dir, 'main.tex'), '% reconciled for IEEE\n');
      appendFileSync(path.join(dir, 'sections/intro.tex'), '% reconciled for IEEE\n');
      handle.complete({ status: 'succeeded', text: 'stub: reconciled for IEEE' });
    };

    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    const candidates = await t.service.contentCandidates(preview);
    const paths = candidates.map((c) => c.path);
    expect(paths).toContain('sections/intro.tex'); // reviewable content, not auto-applied infrastructure
    expect(paths).toContain('main.tex');
    expect(t.service.infraChanges(preview).some((c) => c.path === 'sections/intro.tex')).toBe(
      false,
    );

    // The user accepts only main.tex.
    const main = candidates.find((c) => c.path === 'main.tex');
    await t.service.applyPartial(
      t.project.dir,
      preview,
      new Map([['main.tex', main?.incomingContent ?? null]]),
      IEEE,
    );
    expect(await readFile(mainTex, 'utf8')).toContain('reconciled for IEEE');
    // A rejected section-file change is never written to the real manuscript.
    expect(await readFile(sectionFile, 'utf8')).toBe(
      '\\section{Introduction}\nOriginal intro text.\n',
    );
  });

  it('testApplyPartialWritesExactlyTheProvidedContentResult', async () => {
    const t = await setup();
    await t.scaffold('acm');
    t.fake.behavior = (job, handle) => {
      appendFileSync(path.join(job.workspace as string, 'main.tex'), '% reconciled for IEEE\n');
      handle.complete({ status: 'succeeded', text: 'stub: reconciled for IEEE' });
    };
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    const candidates = await t.service.contentCandidates(preview);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.path).toBe('main.tex');
    expect(candidates[0]?.incomingContent).toContain('reconciled for IEEE');

    // A hand-picked hybrid, neither the untouched content nor the full incoming content: written verbatim.
    const hybrid = `${candidates[0]?.currentContent}\n% only this line was pulled in\n`;
    await t.service.applyPartial(t.project.dir, preview, new Map([['main.tex', hybrid]]), IEEE);
    expect(await t.read('paper/main.tex')).toBe(hybrid);
    // The infra swap still happens alongside.
    expect(await t.exists('paper/IEEEtran.cls')).toBe(true);
    expect(await t.exists('paper/acmart.cls')).toBe(false);
  });

  it('a null result deletes the real file and an unchanged result does not touch it', async () => {
    const t = await setup();
    await t.scaffold('acm');
    await writeFile(path.join(t.project.dir, 'paper/extra.tex'), 'extra');
    t.fake.behavior = (job, handle) => {
      appendFileSync(path.join(job.workspace as string, 'main.tex'), '% changed\n');
      appendFileSync(path.join(job.workspace as string, 'extra.tex'), '% changed\n');
      handle.complete({ status: 'succeeded', text: 'x' });
    };
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    const main = path.join(t.project.dir, 'paper/main.tex');
    const old = new Date(2020, 0, 1);
    await utimes(main, old, old);
    const unchanged = await readFile(main, 'utf8');
    await t.service.applyPartial(
      t.project.dir,
      preview,
      { 'main.tex': unchanged, 'extra.tex': null },
      IEEE,
    );
    expect((await stat(main)).mtime.getFullYear()).toBe(2020);
    expect(await t.exists('paper/extra.tex')).toBe(false);
  });

  it('a path that is not in the results is left as it is', async () => {
    const t = await setup();
    await t.scaffold('acm');
    t.fake.behavior = (job, handle) => {
      appendFileSync(path.join(job.workspace as string, 'main.tex'), '% changed\n');
      handle.complete({ status: 'succeeded', text: 'x' });
    };
    const before = await t.read('paper/main.tex');
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    await t.service.applyPartial(t.project.dir, preview, {}, IEEE);
    expect(await t.read('paper/main.tex')).toBe(before);
  });

  it('infrastructure files that the migration removes are deleted from the real manuscript', async () => {
    const t = await setup();
    await t.scaffold('icml');
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ICML, NEURIPS);
    await t.service.applyPartial(t.project.dir, preview, {}, NEURIPS);
    for (const gone of [
      'icml2026.sty',
      'icml2026.bst',
      'algorithm.sty',
      'algorithmic.sty',
      'fancyhdr.sty',
    ]) {
      expect(await t.exists(`paper/${gone}`), gone).toBe(false);
    }
    expect(await t.exists('paper/neurips_2026.sty')).toBe(true);
    expect(await t.exists('paper/checklist.tex')).toBe(true);
  });

  it('removes every style-* folder but the target, including a hand-made one (existing behaviour)', async () => {
    const t = await setup();
    await t.scaffold('acm');
    await mkdir(path.join(t.project.dir, '.claude/skills/style-custom'), { recursive: true });
    await writeFile(path.join(t.project.dir, '.claude/skills/style-custom/SKILL.md'), 'mine');
    await mkdir(path.join(t.project.dir, '.claude/skills/other'), { recursive: true });
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    await t.service.applyPartial(t.project.dir, preview, {}, IEEE);
    expect((await readdir(path.join(t.project.dir, '.claude/skills'))).sort()).toEqual([
      'acadus',
      'other',
      'style-ieee',
    ]);
  });

  it('a hand-edited snippet stays and the new one is added next to it', async () => {
    const t = await setup();
    await t.scaffold('acm');
    const edited = (await t.read('CLAUDE.md')).replace(
      'ACM manuscript style',
      'ACM manuscript style (my edit)',
    );
    await writeFile(path.join(t.project.dir, 'CLAUDE.md'), edited);
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    await t.service.applyPartial(t.project.dir, preview, {}, IEEE);
    const claudeMd = await t.read('CLAUDE.md');
    expect(claudeMd).toContain('ACM manuscript style (my edit)');
    expect(claudeMd).toContain('IEEE manuscript style');
  });

  it('a plain target removes the venue skill and snippet and adds nothing; no CLAUDE.md is written when there is none', async () => {
    const t = await setup();
    await t.scaffold('acm');
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, PLAIN_TEMPLATE);
    await t.service.applyPartial(t.project.dir, preview, {}, PLAIN_TEMPLATE);
    expect(await t.exists('.claude/skills/style-acm')).toBe(false);
    expect(await t.exists('.claude/skills/style-plain')).toBe(false);
    expect(await t.read('CLAUDE.md')).not.toContain('manuscript style');
    expect(t.platform.state.get('acadus.paperTemplate')).toBe('plain');

    const u = await setup();
    await u.scaffold('plain');
    await rm(path.join(u.project.dir, 'CLAUDE.md'));
    const p2 = await u.service.prepareMigration(
      u.project.dir,
      'paper',
      PLAIN_TEMPLATE,
      PLAIN_TEMPLATE,
    );
    await u.service.applyPartial(u.project.dir, p2, {}, PLAIN_TEMPLATE);
    expect(await u.exists('CLAUDE.md')).toBe(false);
  });

  it('creates CLAUDE.md for a venue target when it is missing', async () => {
    const t = await setup();
    await t.scaffold('plain');
    await rm(path.join(t.project.dir, 'CLAUDE.md'));
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', PLAIN_TEMPLATE, IEEE);
    await t.service.applyPartial(t.project.dir, preview, {}, IEEE);
    const text = await t.read('CLAUDE.md');
    // The snippet follows an empty text after two newlines, as in the Kotlin code.
    expect(text).toBe(
      `\n\n${(await sourceResources().readText('templates/ieee/claude-md-snippet.md')).trim()}\n`,
    );
  });

  it('removes a snippet only on an exact match and keeps the text around it', async () => {
    const t = await setup();
    await t.scaffold('acm');
    const claude = path.join(t.project.dir, 'CLAUDE.md');
    await writeFile(claude, `# Mine\n\n${await t.read('CLAUDE.md')}\n\nAfter.\n`);
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    await t.service.applyPartial(t.project.dir, preview, {}, IEEE);
    const text = await t.read('CLAUDE.md');
    expect(text.startsWith('# Mine\n\n## Acadus')).toBe(true);
    expect(text).toContain('After.');
    expect(text).not.toContain('ACM manuscript style');
    expect(
      text
        .trimEnd()
        .endsWith(
          readFileSync(
            path.join(sourceResources().path('templates/ieee'), 'claude-md-snippet.md'),
            'utf8',
          ).trim(),
        ),
    ).toBe(true);
  });

  it('starts a compile of the manuscript after applying, when the LaTeX engine can', async () => {
    let compiled = 0;
    const t = await setup({
      registrations: [
        (registry) =>
          registry.register(ManuscriptLatexKey, () => ({
            findRootDocument: async () => undefined,
            resolveIncludedFiles: async () => [],
            compileNow: () => void (compiled += 1),
          })),
      ],
    });
    await t.scaffold('acm');
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    await t.service.applyPartial(t.project.dir, preview, {}, IEEE);
    expect(compiled).toBe(1);
  });

  it('discard removes the shadow folder and leaves the manuscript byte-identical', async () => {
    const t = await setup();
    await t.scaffold('acm');
    const before = await Promise.all(
      (await readdir(path.join(t.project.dir, 'paper')))
        .sort()
        .map(async (n) => [n, await readFile(path.join(t.project.dir, 'paper', n), 'utf8')]),
    );
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    await t.service.discardMigration(preview);
    expect(await t.exists('.acadus/migration-shadow')).toBe(false);
    const after = await Promise.all(
      (await readdir(path.join(t.project.dir, 'paper')))
        .sort()
        .map(async (n) => [n, await readFile(path.join(t.project.dir, 'paper', n), 'utf8')]),
    );
    expect(after).toEqual(before);
    // Discarding twice is fine.
    await t.service.discardMigration(preview);
  });

  it('is reachable through the service registration and the scaffolder knows the recorded template', async () => {
    const t = await setup({
      registrations: [(r) => r.register(ProjectScaffolderKey, (ws) => new ProjectScaffolder(ws))],
    });
    await t.scaffold('acm');
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    await t.service.applyPartial(t.project.dir, preview, {}, IEEE);
    expect(await t.workspace.get(ProjectScaffolderKey).currentTemplateId()).toBe('ieee');
    expect(t.workspace.get(TemplateMigrationServiceKey)).toBeInstanceOf(TemplateMigrationService);
  });
});

describe('the review of content changes', () => {
  it('builds a review with the current text as current and the migrated text as incoming', async () => {
    const t = await setup();
    await t.scaffold('acm');
    t.fake.behavior = (job, handle) => {
      appendFileSync(path.join(job.workspace as string, 'main.tex'), '% changed\n');
      handle.complete({ status: 'succeeded', text: 'Summary text.' });
    };
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    const request = await t.service.reviewRequest(preview, IEEE);
    expect(request.title).toBe('Change paper template to IEEE (IEEEtran, conference)');
    expect(request.summary).toBe('Summary text.');
    expect(request.files).toHaveLength(1);
    expect(request.files[0]?.path).toBe('main.tex');
    expect(request.files[0]?.incoming).toBe(`${request.files[0]?.current}% changed\n`);
    const results = TemplateMigrationService.contentResultsFromReview({
      files: [{ path: 'main.tex', content: 'final', hunks: [], accepted: true }],
    });
    expect(results.get('main.tex')).toBe('final');
  });

  it('shows an added or removed content file with a null side', async () => {
    const t = await setup();
    await t.scaffold('acm');
    await writeFile(path.join(t.project.dir, 'paper/old.tex'), 'old');
    t.fake.behavior = (job, handle) => {
      const dir = job.workspace as string;
      appendFileSync(path.join(dir, 'new.tex'), 'new');
      handle.complete({ status: 'succeeded', text: 'x' });
    };
    const preview = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    await t.service.discardMigration(preview);
    // old.tex exists on both sides; new.tex was created by the agent only.
    const again = await t.service.prepareMigration(t.project.dir, 'paper', ACM, IEEE);
    const files = (await t.service.contentCandidates(again)).map((c) => [
      c.path,
      c.currentContent,
      c.incomingContent,
    ]);
    expect(files).toEqual([['new.tex', null, 'new']]);
  });
});
