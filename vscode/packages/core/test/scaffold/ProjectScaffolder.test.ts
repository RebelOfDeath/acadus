import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  ACADUS_CLAUDE_MD_SNIPPET,
  ACADUS_CONF_TEMPLATE,
  ACADUS_EXP_REQUIREMENT,
  ACADUS_SKILL_MD,
  EXAMPLE_PRODUCER_SCRIPT,
  GITIGNORE_BLOCK,
  initializeNotificationText,
  initializeSummaryText,
  MANIFEST_SKELETON,
  PAPER_TEMPLATES,
  PLAIN_TEMPLATE,
  ProjectScaffolderKey,
  registerScaffoldServices,
  requirementName,
  type ScaffoldOptions,
  scaffoldProject,
  ProvenanceGraphServiceKey,
  type ProvenanceGraphService,
  type ServiceRegistration,
} from '../../src';
import { NodeEnvironment, NodeProcessRunner, sha256Hex } from '../../src/node';
import { sourceResources } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import {
  bundledResources,
  createRealWorkspace,
  GIT_TEST_ENV,
  STAND_IN_ACADUS_STY,
} from '../helpers/c7Workspace';

const projects = useTempProjects();
const execFileAsync = promisify(execFile);

async function scaffold(dir: string, root = 'paper', options: ScaffoldOptions = {}) {
  const { platform } = createRealWorkspace(dir, { resources: true });
  return await scaffoldProject(platform, dir, root, options);
}

const read = (dir: string, rel: string): Promise<string> => readFile(path.join(dir, rel), 'utf8');
const exists = async (dir: string, rel: string): Promise<boolean> =>
  (await stat(path.join(dir, rel)).catch(() => undefined)) !== undefined;
const sha = async (file: string): Promise<string> => sha256Hex(await readFile(file));

describe('ProjectScaffolder', () => {
  it('testPlainTemplateCreatesMinimalManuscript', async () => {
    const p = await projects.create();
    await scaffold(p.dir, 'paper', { paperTemplate: PLAIN_TEMPLATE.id });
    expect(await read(p.dir, 'paper/main.tex')).toBe(
      '\\documentclass{article}\n\\usepackage{acadus}\n\\begin{document}\n\\title{My Paper}\n\\maketitle\n\\end{document}\n',
    );
    expect(await exists(p.dir, 'paper/acadus.sty')).toBe(true);
    // A plain template creates no style-adherence skill.
    expect(await exists(p.dir, '.claude/skills/style-plain')).toBe(false);
  });

  it('testEachBundledTemplateScaffoldsManuscriptFilesAndSkill', async () => {
    for (const template of PAPER_TEMPLATES.filter((t) => t !== PLAIN_TEMPLATE)) {
      const p = await projects.create();
      await scaffold(p.dir, 'paper', { paperTemplate: template.id });
      const resources = sourceResources();
      for (const file of template.manuscriptFiles) {
        expect(await exists(p.dir, `paper/${file}`), `${file} missing for ${template.id}`).toBe(
          true,
        );
        // Byte for byte the bundled file.
        expect(await sha(path.join(p.dir, 'paper', file))).toBe(
          await sha(resources.path(`templates/${template.id}/${file}`)),
        );
      }
      expect(await exists(p.dir, 'paper/acadus.sty')).toBe(true);
      expect(await read(p.dir, 'paper/main.tex')).toContain('\\usepackage{acadus}');

      const skill = await read(p.dir, `.claude/skills/style-${template.id}/SKILL.md`);
      expect(skill).toContain(`style-${template.id}`);
      expect(skill).toBe(await resources.readText(`templates/${template.id}/SKILL.md`));

      const claudeMd = await read(p.dir, 'CLAUDE.md');
      expect(claudeMd).toContain(template.displayName.split(' (')[0] as string);
      expect(claudeMd).toContain(
        (await resources.readText(`templates/${template.id}/claude-md-snippet.md`)).trim(),
      );

      // Internal-only research and licensing files never leak into the scaffolded project.
      expect(await exists(p.dir, 'paper/guidelines.md')).toBe(false);
      expect(await exists(p.dir, 'paper/NOTICE.md')).toBe(false);
      expect(await exists(p.dir, 'paper/source')).toBe(false);
    }
  });

  it('testScaffoldIsIdempotent', async () => {
    const p = await projects.create();
    await scaffold(p.dir, 'paper', { paperTemplate: 'acm' });
    const mainBefore = await read(p.dir, 'paper/main.tex');
    const claudeBefore = await read(p.dir, 'CLAUDE.md');
    const gitignoreBefore = await read(p.dir, '.gitignore');
    const second = await scaffold(p.dir, 'paper', { paperTemplate: 'acm' });
    expect(await read(p.dir, 'paper/main.tex')).toBe(mainBefore);
    expect(await read(p.dir, 'CLAUDE.md')).toBe(claudeBefore);
    expect(await read(p.dir, '.gitignore')).toBe(gitignoreBefore);
    expect(second.created).toEqual([]);
    expect(second.skipped).toContain('paper/main.tex');
    expect(second.skipped).toContain('CLAUDE.md');
    expect(second.skipped).toContain('.gitignore');
    expect(second.skipped).toContain('.claude/settings.json');
    expect(second.skipped).toContain('requirements.txt');
  });

  it('creates the folders first, each with an empty .gitkeep, and skips existing ones', async () => {
    const p = await projects.create();
    await mkdir(path.join(p.dir, 'data'));
    await writeFile(path.join(p.dir, 'data/keep-me.csv'), 'x');
    const result = await scaffold(p.dir, 'paper/');
    expect(result.skipped[0]).toBe('data/');
    expect(result.created.slice(0, 4)).toEqual(['scripts/', 'results/', 'figures/', 'paper/']);
    for (const folder of ['scripts', 'results', 'figures', 'paper']) {
      const names = (await readdir(path.join(p.dir, folder))).sort();
      expect(names, folder).toEqual(
        folder === 'paper' ? ['.gitkeep', 'acadus.sty', 'main.tex'] : ['.gitkeep'],
      );
    }
    expect(await readdir(path.join(p.dir, 'data'))).toEqual(['keep-me.csv']);
    expect(await read(p.dir, 'scripts/.gitkeep')).toBe('');
  });

  it('the result strings follow the Kotlin order and form', async () => {
    const p = await projects.create();
    await execFileAsync('git', ['init', '-q'], { cwd: p.dir, env: GIT_TEST_ENV });
    const result = await scaffold(p.dir, 'paper', {
      createExampleProducer: true,
      initGitIfAbsent: true,
    });
    expect(result.created).toEqual([
      'data/',
      'scripts/',
      'results/',
      'figures/',
      'paper/',
      '.acadus/manifest.yaml',
      '.acadus/acadus.conf',
      '.claude/settings.json',
      '.claude/skills/acadus/SKILL.md',
      'CLAUDE.md',
      'paper/main.tex',
      'paper/acadus.sty',
      'scripts/example_producer.py',
      '.gitignore',
      'requirements.txt',
    ]);
    expect(result.skipped).toEqual([]);
  });

  it('writes the manifest skeleton, the config template and the example producer byte for byte', async () => {
    const p = await projects.create();
    await scaffold(p.dir, 'paper', { createExampleProducer: true });
    expect(await read(p.dir, '.acadus/manifest.yaml')).toBe(MANIFEST_SKELETON);
    expect(await read(p.dir, '.acadus/acadus.conf')).toBe(ACADUS_CONF_TEMPLATE);
    expect(await read(p.dir, 'scripts/example_producer.py')).toBe(EXAMPLE_PRODUCER_SCRIPT);
    expect(MANIFEST_SKELETON.startsWith('version: 1\nproducers:\n')).toBe(true);
    expect(MANIFEST_SKELETON.endsWith('format: ".2%"')).toBe(true);
    expect(MANIFEST_SKELETON).toContain('selector: $.accuracy');
    expect(
      ACADUS_CONF_TEMPLATE.startsWith(
        '# Acadus project config — commit this file; never put api-key here.\n',
      ),
    ).toBe(true);
    expect(EXAMPLE_PRODUCER_SCRIPT).toContain('result = {"accuracy": 0.924}');
  });

  it('a manifest skeleton parses as a manifest with no producers', async () => {
    const { parse } = await import('yaml');
    expect(parse(MANIFEST_SKELETON)).toEqual({ version: 1, producers: null });
  });

  it('the acadus skill starts with its front matter and names the MCP tools', async () => {
    const p = await projects.create();
    await scaffold(p.dir);
    const skill = await read(p.dir, '.claude/skills/acadus/SKILL.md');
    expect(skill).toBe(ACADUS_SKILL_MD);
    expect(skill.startsWith('---\nname: acadus\ndescription: ')).toBe(true);
    for (const tool of [
      'acadus_status',
      'acadus_register_producer',
      'acadus_regenerate_all_stale',
      'acadus_apply_rewrite',
      'acadus_compile_manuscript',
      'acadus_update_setting',
    ]) {
      expect(skill).toContain(`\`${tool}\``);
    }
  });

  it('does not overwrite a skill, manifest or manuscript that exists', async () => {
    const p = await projects.create(undefined, {
      files: {
        '.claude/skills/acadus/SKILL.md': 'mine',
        '.acadus/manifest.yaml': 'version: 1\nproducers: []\n',
        'paper/main.tex': '\\documentclass{x}',
      },
    });
    const result = await scaffold(p.dir);
    expect(await read(p.dir, '.claude/skills/acadus/SKILL.md')).toBe('mine');
    expect(await read(p.dir, '.acadus/manifest.yaml')).toBe('version: 1\nproducers: []\n');
    expect(await read(p.dir, 'paper/main.tex')).toBe('\\documentclass{x}');
    expect(result.skipped).toEqual(
      expect.arrayContaining([
        '.claude/skills/acadus/SKILL.md',
        '.acadus/manifest.yaml',
        'paper/main.tex',
        'paper/',
      ]),
    );
  });

  it('copies the stand-in acadus.sty only when the resource exists, and skips it silently otherwise', async () => {
    const p = await projects.create();
    const { platform } = createRealWorkspace(p.dir, {
      platform: {
        resources: {
          path: () => '/none',
          readText: async () => Promise.reject(new Error('ENOENT')),
          list: async () => [],
        },
      },
    });
    const result = await scaffoldProject(platform, p.dir, 'paper', {});
    expect(await exists(p.dir, 'paper/acadus.sty')).toBe(false);
    expect(result.created).not.toContain('paper/acadus.sty');
    void STAND_IN_ACADUS_STY;
    void bundledResources;
  });

  describe('.claude/settings.json (ARS plugin)', () => {
    const fresh =
      '{\n' +
      '    "extraKnownMarketplaces": {\n' +
      '        "academic-research-skills": {\n' +
      '            "source": {\n' +
      '                "source": "github",\n' +
      '                "repo": "Imbad0202/academic-research-skills"\n' +
      '            }\n' +
      '        }\n' +
      '    },\n' +
      '    "enabledPlugins": {\n' +
      '        "academic-research-skills@academic-research-skills": true\n' +
      '    }\n' +
      '}';

    it('writes the new file the way the plugin does (4-space indent, marketplaces then plugins)', async () => {
      const p = await projects.create();
      await scaffold(p.dir);
      expect(await read(p.dir, '.claude/settings.json')).toBe(fresh);
    });

    it('keeps the other keys of an existing file and reports the merge', async () => {
      const p = await projects.create(undefined, {
        files: {
          '.claude/settings.json':
            '{"permissions": {"allow": ["Bash(ls)"]}, "enabledPlugins": {"other@m": true}, "extraKnownMarketplaces": {"m": {"x": 1}}}',
        },
      });
      const result = await scaffold(p.dir);
      const merged = JSON.parse(await read(p.dir, '.claude/settings.json')) as Record<
        string,
        unknown
      >;
      expect(Object.keys(merged)).toEqual([
        'permissions',
        'enabledPlugins',
        'extraKnownMarketplaces',
      ]);
      expect(merged.permissions).toEqual({ allow: ['Bash(ls)'] });
      expect(merged.enabledPlugins).toEqual({
        'other@m': true,
        'academic-research-skills@academic-research-skills': true,
      });
      expect(Object.keys(merged.extraKnownMarketplaces as object)).toEqual([
        'm',
        'academic-research-skills',
      ]);
      expect(result.created).toContain('.claude/settings.json (merged ARS plugin config)');
    });

    it('leaves a file that already has the marketplace byte-unchanged and a second run skips it', async () => {
      const p = await projects.create();
      await scaffold(p.dir);
      const second = await scaffold(p.dir);
      expect(second.skipped).toContain('.claude/settings.json');
      expect(await read(p.dir, '.claude/settings.json')).toBe(fresh);
      const own = '{"extraKnownMarketplaces":{"academic-research-skills":{"mine":true}}}';
      const q = await projects.create(undefined, { files: { '.claude/settings.json': own } });
      await scaffold(q.dir);
      expect(await read(q.dir, '.claude/settings.json')).toBe(own);
    });

    it('FIXED: a file that is not a JSON object is left alone instead of being replaced', async () => {
      for (const text of ['{ not json', '[1, 2]', '"text"', '// a comment\n{}', '']) {
        const p = await projects.create(undefined, { files: { '.claude/settings.json': text } });
        const result = await scaffold(p.dir);
        expect(await read(p.dir, '.claude/settings.json'), JSON.stringify(text)).toBe(text);
        expect(result.skipped).toContain('.claude/settings.json');
      }
    });

    it('replaces an enabledPlugins that is not an object', async () => {
      const p = await projects.create(undefined, {
        files: { '.claude/settings.json': '{"enabledPlugins": [1]}' },
      });
      await scaffold(p.dir);
      const merged = JSON.parse(await read(p.dir, '.claude/settings.json')) as Record<
        string,
        unknown
      >;
      expect(merged.enabledPlugins).toEqual({
        'academic-research-skills@academic-research-skills': true,
      });
    });

    it('leaves no temporary file', async () => {
      const p = await projects.create();
      await scaffold(p.dir);
      expect((await readdir(path.join(p.dir, '.claude'))).sort()).toEqual([
        'settings.json',
        'skills',
      ]);
    });
  });

  describe('CLAUDE.md', () => {
    it('is created with the snippet as it is (no trailing newline) when missing', async () => {
      const p = await projects.create();
      await scaffold(p.dir);
      expect(await read(p.dir, 'CLAUDE.md')).toBe(ACADUS_CLAUDE_MD_SNIPPET);
      expect(ACADUS_CLAUDE_MD_SNIPPET.startsWith('## Acadus\n\nThis project uses Acadus for')).toBe(
        true,
      );
    });

    it('appends after a blank line to an existing file, and a second run changes nothing', async () => {
      const p = await projects.create(undefined, { files: { 'CLAUDE.md': '# Notes\n' } });
      const first = await scaffold(p.dir);
      expect(await read(p.dir, 'CLAUDE.md')).toBe(`# Notes\n\n${ACADUS_CLAUDE_MD_SNIPPET}\n`);
      expect(first.created).toContain('CLAUDE.md (appended)');
      await scaffold(p.dir);
      expect(await read(p.dir, 'CLAUDE.md')).toBe(`# Notes\n\n${ACADUS_CLAUDE_MD_SNIPPET}\n`);
    });

    it('chooses the gap by how the file ends', async () => {
      const cases: [string, string][] = [
        ['', `${ACADUS_CLAUDE_MD_SNIPPET}\n`],
        ['# A', `# A\n\n${ACADUS_CLAUDE_MD_SNIPPET}\n`],
        ['# A\n', `# A\n\n${ACADUS_CLAUDE_MD_SNIPPET}\n`],
        ['# A\n\n', `# A\n\n${ACADUS_CLAUDE_MD_SNIPPET}\n`],
        ['# A\r\n', `# A\r\n\n${ACADUS_CLAUDE_MD_SNIPPET}\n`],
      ];
      for (const [existing, expected] of cases) {
        const p = await projects.create(undefined, { files: { 'CLAUDE.md': existing } });
        await scaffold(p.dir);
        expect(await read(p.dir, 'CLAUDE.md'), JSON.stringify(existing)).toBe(expected);
      }
    });

    it('does not append when the snippet is already somewhere in the file', async () => {
      const p = await projects.create(undefined, {
        files: { 'CLAUDE.md': `intro\n\n  ${ACADUS_CLAUDE_MD_SNIPPET}  \n\nmore\n` },
      });
      const result = await scaffold(p.dir);
      expect(await read(p.dir, 'CLAUDE.md')).toBe(
        `intro\n\n  ${ACADUS_CLAUDE_MD_SNIPPET}  \n\nmore\n`,
      );
      expect(result.skipped).toContain('CLAUDE.md');
    });

    it('a venue snippet follows the acadus snippet', async () => {
      const p = await projects.create();
      await scaffold(p.dir, 'paper', { paperTemplate: 'ieee' });
      const text = await read(p.dir, 'CLAUDE.md');
      expect(text.startsWith(`${ACADUS_CLAUDE_MD_SNIPPET}\n\n## IEEE manuscript style`)).toBe(true);
    });
  });

  describe('.gitignore', () => {
    it('gets the block, as it is when the file is new', async () => {
      const p = await projects.create();
      await scaffold(p.dir);
      const text = await read(p.dir, '.gitignore');
      expect(text).toBe(GITIGNORE_BLOCK);
      expect(text).toBe(
        '# Acadus plugin caches\n.acadus/runs/\n.acadus/exports/\n.acadus/agent-jobs/\n.acadus/graph.json\n.acadus/latex-state.json\n.acadus/migration-shadow/',
      );
    });

    it('appends the block after existing text, once', async () => {
      const p = await projects.create(undefined, { files: { '.gitignore': 'node_modules/\n' } });
      await scaffold(p.dir);
      await scaffold(p.dir);
      expect(await read(p.dir, '.gitignore')).toBe(`node_modules/\n\n${GITIGNORE_BLOCK}\n`);
    });

    it('adds results/ and figures/ as a second block when asked', async () => {
      const p = await projects.create();
      await scaffold(p.dir, 'paper', { gitignoreArtifacts: true });
      expect(await read(p.dir, '.gitignore')).toBe(`${GITIGNORE_BLOCK}\n\nresults/\nfigures/\n`);
      await scaffold(p.dir, 'paper', { gitignoreArtifacts: true });
      expect(await read(p.dir, '.gitignore')).toBe(`${GITIGNORE_BLOCK}\n\nresults/\nfigures/\n`);
    });

    it('does not ignore the jobs and experiments state folders (as in the plugin)', () => {
      expect(GITIGNORE_BLOCK).not.toContain('.acadus/jobs/');
      expect(GITIGNORE_BLOCK).not.toContain('.acadus/experiments/');
    });
  });

  describe('requirements.txt', () => {
    it('testRequirementsGetTheAcadusExpLine', async () => {
      const p = await projects.create();
      await scaffold(p.dir);
      expect(await read(p.dir, 'requirements.txt')).toBe(
        'acadus-exp @ git+ssh://git@github.com/JetBrains-Research/acadus-exp.git\n',
      );
      expect(ACADUS_EXP_REQUIREMENT).toBe(
        'acadus-exp @ git+ssh://git@github.com/JetBrains-Research/acadus-exp.git',
      );
      expect(await read(p.dir, 'requirements.txt')).not.toContain('acadus-provenance');
    });

    it('testTheRequirementLineIsAddedOnceAndAfterExistingLines', async () => {
      const p = await projects.create(undefined, {
        files: { 'requirements.txt': 'numpy>=1.26\n' },
      });
      await scaffold(p.dir);
      await scaffold(p.dir);
      const lines = (await read(p.dir, 'requirements.txt'))
        .split('\n')
        .filter((l) => l.trim() !== '');
      expect(lines).toEqual(['numpy>=1.26', ACADUS_EXP_REQUIREMENT]);
    });

    it('testARequirementThatAlreadyNamesAcadusExpIsLeftAlone', async () => {
      for (const line of [
        'acadus-exp==0.1.0',
        'acadus_exp @ git+https://example.org/x.git',
        'Acadus-Exp[mcp]>=0.2',
        'acadus-exp',
        'Acadus_Exp>=0.2',
      ]) {
        const p = await projects.create(undefined, {
          files: { 'requirements.txt': `numpy\n${line}\n` },
        });
        const result = await scaffold(p.dir);
        expect(await read(p.dir, 'requirements.txt'), line).toBe(`numpy\n${line}\n`);
        expect(result.skipped).toContain('requirements.txt');
      }
    });

    it('testNoRequirementsFileWhenTheOptionIsOff', async () => {
      const p = await projects.create();
      await scaffold(p.dir, 'paper', { appendRequirements: false });
      expect(await exists(p.dir, 'requirements.txt')).toBe(false);
    });

    it('testRequirementNameReadsThePackageOfALine', () => {
      expect(requirementName('acadus-exp @ git+ssh://git@github.com/x/y.git')).toBe('acadus-exp');
      expect(requirementName('numpy>=1.26')).toBe('numpy');
      expect(requirementName("  Acadus_Exp[extra] ; python_version>'3.9'")).toBe('acadus-exp');
      expect(requirementName('# acadus-exp')).toBeUndefined();
      expect(requirementName('-r other.txt')).toBeUndefined();
      expect(requirementName('')).toBeUndefined();
      expect(requirementName('   ')).toBeUndefined();
      expect(requirementName('==1.0')).toBeUndefined();
      expect(requirementName('zope.interface')).toBe('zope.interface');
    });

    it('reads a CRLF requirements file and a file without a trailing newline', async () => {
      const p = await projects.create(undefined, {
        files: { 'requirements.txt': 'numpy\r\nacadus_exp>=0.2' },
      });
      await scaffold(p.dir);
      expect(await read(p.dir, 'requirements.txt')).toBe('numpy\r\nacadus_exp>=0.2');
      const q = await projects.create(undefined, { files: { 'requirements.txt': 'numpy' } });
      await scaffold(q.dir);
      expect(await read(q.dir, 'requirements.txt')).toBe(`numpy\n\n${ACADUS_EXP_REQUIREMENT}\n`);
    });
  });

  describe('git init', () => {
    it('initializes a repository when none exists and says so', async () => {
      const p = await projects.create();
      const result = await scaffold(p.dir, 'paper', { initGitIfAbsent: true });
      expect(result.created).toContain('.git/ (initialized)');
      expect(await exists(p.dir, '.git')).toBe(true);
    });

    it('does nothing when a .git entry exists', async () => {
      const p = await projects.create();
      await mkdir(path.join(p.dir, '.git'));
      const result = await scaffold(p.dir, 'paper', { initGitIfAbsent: true });
      expect(result.created).not.toContain('.git/ (initialized)');
      expect(result.skipped).not.toContain('.git/ (init failed)');
    });

    it('with git missing from PATH the summary says one item was skipped and nothing throws', async () => {
      const p = await projects.create();
      const env = new NodeEnvironment({ env: { PATH: '' } });
      const { platform } = createRealWorkspace(p.dir, {
        env: { PATH: '' },
        platform: {
          process: new NodeProcessRunner(env),
          env,
          resources: bundledResources(),
        },
      });
      const result = await scaffoldProject(platform, p.dir, 'paper', { initGitIfAbsent: true });
      expect(result.skipped).toEqual(['.git/ (init failed)']);
      expect(await exists(p.dir, '.git')).toBe(false);
    });

    it('does not run git unless asked', async () => {
      const p = await projects.create();
      await scaffold(p.dir);
      expect(await exists(p.dir, '.git')).toBe(false);
    });
  });

  describe('edge cases', () => {
    it('an unknown template id scaffolds the plain template', async () => {
      const p = await projects.create();
      await scaffold(p.dir, 'paper', { paperTemplate: 'nope' });
      expect(await read(p.dir, 'paper/main.tex')).toContain('\\title{My Paper}');
    });

    it('a manuscript root that is a nested folder', async () => {
      const p = await projects.create();
      const result = await scaffold(p.dir, 'docs/paper');
      expect(await exists(p.dir, 'docs/paper/main.tex')).toBe(true);
      expect(result.created).toContain('docs/paper/');
    });

    it('works in a folder with spaces and non-ASCII characters', async () => {
      const p = await projects.create(undefined, { hostileName: true });
      await scaffold(p.dir, 'paper', { paperTemplate: 'neurips' });
      expect(await exists(p.dir, 'paper/neurips_2026.sty')).toBe(true);
    });

    it('a template file that already exists is skipped, not overwritten', async () => {
      const p = await projects.create(undefined, {
        files: { 'paper/references.bib': '@misc{mine,}' },
      });
      const result = await scaffold(p.dir, 'paper', { paperTemplate: 'acm' });
      expect(await read(p.dir, 'paper/references.bib')).toBe('@misc{mine,}');
      expect(result.skipped).toContain('paper/references.bib');
    });
  });
});

describe('ProjectScaffolder as a service', () => {
  async function service(dir: string, extra: ServiceRegistration[] = []) {
    const { workspace, platform } = createRealWorkspace(dir, {
      resources: true,
      registrations: [registerScaffoldServices, ...extra],
    });
    return { scaffolder: workspace.get(ProjectScaffolderKey), platform, workspace };
  }

  it('testInitializeDryRunTouchesNothing', async () => {
    const p = await projects.create();
    const { scaffolder } = await service(p.dir);
    const report = await scaffolder.initializeProject({ dryRun: true });
    expect(report.dryRun).toBe(true);
    expect(report.manuscriptRoot).toBe('paper/');
    expect(report.template).toBe('plain');
    expect(report.created).toContain('.acadus/manifest.yaml');
    expect(report.skipped).toEqual([]);
    expect(await readdir(p.dir)).toEqual([]);
  });

  it('testUnknownTemplateIsRefusedInsteadOfFallingBackToPlain', async () => {
    const p = await projects.create();
    const { scaffolder } = await service(p.dir);
    await expect(scaffolder.initializeProject({ template: 'nope' })).rejects.toThrow(
      "Unknown template 'nope'. Use one of plain, acm, ieee, neurips, icml, iclr, aaai.",
    );
    expect(await readdir(p.dir)).toEqual([]);
  });

  it('a real run records the manuscript root and the template, and rebuilds the graph', async () => {
    const p = await projects.create();
    let rebuilds = 0;
    const graph = {
      rebuild: async () => void (rebuilds += 1),
    } as unknown as ProvenanceGraphService;
    const { scaffolder, platform } = await service(p.dir, [
      (r) => r.register(ProvenanceGraphServiceKey, () => graph),
    ]);
    const report = await scaffolder.initializeProject({
      manuscriptRoot: ' /my-paper/ ',
      template: ' ACM ',
      initGitIfAbsent: false,
    });
    expect(report).toMatchObject({ dryRun: false, manuscriptRoot: 'my-paper/', template: 'acm' });
    expect(report.created).toContain('my-paper/main.tex');
    expect(platform.settings.get('acadus.manuscript.root')).toBe('my-paper/');
    expect(platform.state.get('acadus.paperTemplate')).toBe('acm');
    expect(rebuilds).toBe(1);
    expect(await exists(p.dir, 'my-paper/acmart.cls')).toBe(true);
  });

  it('uses paper for a blank manuscript root and refuses a root that leaves the project', async () => {
    const p = await projects.create();
    const { scaffolder } = await service(p.dir);
    expect(
      (await scaffolder.initializeProject({ manuscriptRoot: ' / ', dryRun: true })).manuscriptRoot,
    ).toBe('paper/');
    await expect(scaffolder.initializeProject({ manuscriptRoot: '../out' })).rejects.toThrow(
      'The manuscript root must be a folder inside the project.',
    );
  });

  it('defaults: requirements on, everything else off', async () => {
    const p = await projects.create();
    const { scaffolder } = await service(p.dir);
    const report = await scaffolder.initializeProject({ dryRun: true });
    expect(report.created).toContain('requirements.txt');
    expect(report.created).not.toContain('scripts/example_producer.py');
    expect(report.created).not.toContain('.git/ (initialized)');
  });

  it('lists the seven templates in order, with the current one marked', async () => {
    const p = await projects.create();
    const { scaffolder, platform } = await service(p.dir);
    await platform.state.update('acadus.paperTemplate', 'icml');
    const list = await scaffolder.listTemplates();
    expect(list.map((t) => t.name)).toEqual([
      'Plain (no venue template)',
      'ACM (acmart, sigconf)',
      'IEEE (IEEEtran, conference)',
      'NeurIPS',
      'ICML',
      'ICLR (iclr2026_conference)',
      'AAAI (aaai2026)',
    ]);
    expect(list.filter((t) => t.current).map((t) => t.id)).toEqual(['icml']);
    expect(list[4]?.manuscriptFiles).toEqual([
      'main.tex',
      'icml2026.sty',
      'icml2026.bst',
      'algorithm.sty',
      'algorithmic.sty',
      'fancyhdr.sty',
      'references.bib',
    ]);
  });

  it('detects the template of a fresh clone when none is recorded', async () => {
    const p = await projects.create();
    await scaffold(p.dir, 'paper', { paperTemplate: 'icml' });
    const { scaffolder, platform } = await service(p.dir);
    expect(platform.state.get('acadus.paperTemplate')).toBe('plain');
    expect(await scaffolder.currentTemplateId()).toBe('icml');
    expect((await scaffolder.currentTemplate()).displayName).toBe('ICML');
  });

  it('prefers the recorded template, and falls back to plain', async () => {
    const p = await projects.create();
    await scaffold(p.dir, 'paper', { paperTemplate: 'icml' });
    const { scaffolder, platform } = await service(p.dir);
    await platform.state.update('acadus.paperTemplate', 'acm');
    expect(await scaffolder.currentTemplateId()).toBe('acm');
    const empty = await projects.create();
    expect(await (await service(empty.dir)).scaffolder.currentTemplateId()).toBe('plain');
  });

  it('detects in a manuscript root set to another folder, blank meaning paper/', async () => {
    const p = await projects.create();
    await scaffold(p.dir, 'draft', { paperTemplate: 'ieee' });
    const { scaffolder, platform } = await service(p.dir);
    await platform.settings.update('acadus.manuscript.root', 'draft', 'workspace');
    expect(await scaffolder.currentTemplateId()).toBe('ieee');
    await platform.settings.update('acadus.manuscript.root', '  ', 'workspace');
    expect(await scaffolder.currentTemplateId()).toBe('plain');
  });

  it('dryRun reports what a real run would create, in a throwaway folder', async () => {
    const p = await projects.create();
    const { scaffolder } = await service(p.dir);
    const dry = await scaffolder.dryRun('paper', { paperTemplate: 'neurips' });
    expect(dry.created).toContain('paper/checklist.tex');
    expect(await readdir(p.dir)).toEqual([]);
    const real = await scaffolder.scaffold('paper', { paperTemplate: 'neurips' });
    expect(real.created).toEqual(dry.created);
  });
});

describe('initialize texts', () => {
  it('FIXED: the completion text names a scaffold, not a regeneration of 0 producers', () => {
    const text = initializeNotificationText({ created: ['a', 'b', 'c'], skipped: [] });
    expect(text).toBe('Initialized the Acadus project: 3 items created.');
    expect(text).not.toContain('Regenerated');
    expect(initializeNotificationText({ created: ['a'], skipped: [] })).toBe(
      'Initialized the Acadus project: 1 item created.',
    );
    expect(initializeNotificationText({ created: [], skipped: ['a'] })).toBe(
      'Initialized the Acadus project: 0 items created.',
    );
  });

  it('the dialog summary reads like the Kotlin one', () => {
    expect(initializeSummaryText({ created: ['a', 'b'], skipped: ['c'] })).toBe(
      'Created 2 item(s). Skipped 1 existing item(s).',
    );
    expect(initializeSummaryText({ created: [], skipped: ['c'] })).toBe(
      'Skipped 1 existing item(s).',
    );
    expect(initializeSummaryText({ created: ['a'], skipped: [] })).toBe('Created 1 item(s).');
    expect(initializeSummaryText({ created: [], skipped: [] })).toBe('Nothing to create.');
  });
});
