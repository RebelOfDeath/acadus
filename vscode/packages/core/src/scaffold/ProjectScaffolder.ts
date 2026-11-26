import path from 'node:path';
import {
  type AcadusWorkspace,
  type FileSystem,
  type ProcessRunner,
  type Resources,
  ProvenanceGraphServiceKey,
  serviceKey,
  ToolError,
} from '../contracts';
import {
  PAPER_TEMPLATES,
  type PaperTemplate,
  detectPaperTemplate,
  findPaperTemplate,
  paperTemplateFromId,
  PLAIN_TEMPLATE,
} from './PaperTemplate';
import {
  ACADUS_CLAUDE_MD_SNIPPET,
  ACADUS_CONF_TEMPLATE,
  ACADUS_SKILL_MD,
  EXAMPLE_PRODUCER_SCRIPT,
  GITIGNORE_BLOCK,
  MANIFEST_SKELETON,
} from './texts';

/**
 * The line `requirements.txt` gets: acadus-exp, whose `acadus_exp.artifact` module declares a script's
 * figures and values and writes its run record. The form is the one acadus-exp's README documents for
 * installing from the JetBrains Research organization, which is reached over SSH.
 */
export const ACADUS_EXP_REQUIREMENT =
  'acadus-exp @ git+ssh://git@github.com/JetBrains-Research/acadus-exp.git';

const PLAIN_MAIN_TEX =
  '\\documentclass{article}\n\\usepackage{acadus}\n\\begin{document}\n\\title{My Paper}\n\\maketitle\n\\end{document}\n';

const ARS_MARKETPLACE_KEY = 'academic-research-skills';
const ARS_PLUGIN_KEY = 'academic-research-skills@academic-research-skills';

export interface ScaffoldOptions {
  createExampleProducer?: boolean;
  initGitIfAbsent?: boolean;
  /** Default true. */
  appendRequirements?: boolean;
  /** Add `results/` and `figures/` to `.gitignore`. Default false: produced artifacts are committed. */
  gitignoreArtifacts?: boolean;
  /** A template id; unknown ids mean Plain. Default `plain`. */
  paperTemplate?: string;
}

/** What a scaffold did: paths relative to the project (`<rel>/` for a folder, `<rel> (appended)` for an append, ...). */
export interface ScaffoldResult {
  created: string[];
  skipped: string[];
}

/**
 * The package a `requirements.txt` line names: the leading letters, digits, `-`, `_` and `.` of the line,
 * lower case with `_` read as `-`. `undefined` for a blank line, a comment and an option line.
 * Kotlin: `ProjectScaffolder.requirementName`.
 */
export function requirementName(line: string): string | undefined {
  const text = line.trim();
  if (text === '' || text.startsWith('#') || text.startsWith('-')) return undefined;
  let name = '';
  for (const unit of text.split('')) {
    if (/^[\p{L}\p{Nd}]$/u.test(unit) || unit === '-' || unit === '_' || unit === '.') name += unit;
    else break;
  }
  const normalized = name.toLowerCase().replaceAll('_', '-');
  return normalized === '' ? undefined : normalized;
}

function trimEndChar(text: string, ch: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === ch) end -= 1;
  return text.slice(0, end);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function splitLines(text: string): string[] {
  return text.split(/\r\n|\n|\r/);
}

/** What `scaffoldProject` needs from the platform. */
export interface ScaffoldPlatform {
  readonly fs: FileSystem;
  readonly process: ProcessRunner;
  readonly resources: Resources;
}

/**
 * Idempotent project scaffolder: creates only what is missing and never overwrites. Both the Initialize
 * command and the dry run use it. Kotlin: `ProjectScaffolder.scaffold`.
 *
 * Order of work and result strings are the Kotlin ones: the folders, `.acadus/manifest.yaml`,
 * `.acadus/acadus.conf`, `.claude/settings.json` (ARS plugin), the `acadus` skill and its `CLAUDE.md`
 * section, the manuscript (plain skeleton or venue files, style skill and snippet), `acadus.sty`, the example
 * producer, `.gitignore`, `requirements.txt`, `git init`.
 */
export async function scaffoldProject(
  platform: ScaffoldPlatform,
  baseDir: string,
  manuscriptRoot: string,
  options: ScaffoldOptions = {},
): Promise<ScaffoldResult> {
  const { fs, process: runner, resources } = platform;
  const created: string[] = [];
  const skipped: string[] = [];
  const abs = (rel: string): string => path.join(baseDir, ...rel.split('/'));
  const exists = async (rel: string): Promise<boolean> => (await fs.stat(abs(rel))) !== undefined;

  const bundled = async (relative: string): Promise<string | undefined> => {
    try {
      return await resources.readText(relative);
    } catch {
      return undefined;
    }
  };

  const createDir = async (rel: string): Promise<void> => {
    if (await exists(rel)) {
      skipped.push(`${rel}/`);
      return;
    }
    await fs.mkdir(abs(rel));
    await fs.writeFile(path.join(abs(rel), '.gitkeep'), '');
    created.push(`${rel}/`);
  };

  const createFile = async (rel: string, content: string): Promise<void> => {
    if (await exists(rel)) {
      skipped.push(rel);
      return;
    }
    await fs.writeFile(abs(rel), content);
    created.push(rel);
  };

  const appendFile = async (rel: string, content: string): Promise<void> => {
    if (await exists(rel)) {
      const existing = await fs.readText(abs(rel));
      if (!existing.includes(content.trim())) {
        // A blank line between sections, so appended Markdown headings stay headings.
        const gap =
          existing === '' || existing.endsWith('\n\n')
            ? ''
            : existing.endsWith('\n')
              ? '\n'
              : '\n\n';
        await fs.writeFile(abs(rel), `${existing}${gap}${content.trimEnd()}\n`);
        created.push(`${rel} (appended)`);
      } else {
        skipped.push(rel);
      }
    } else {
      await fs.writeFile(abs(rel), content);
      created.push(rel);
    }
  };

  // Registers the bundled ARS (academic-research-skills) plugin so citation checking works out of the box,
  // without clobbering the marketplaces and plugins the user already configured.
  const mergeArsClaudeSettings = async (): Promise<void> => {
    const rel = '.claude/settings.json';
    let existing: Record<string, unknown> | undefined;
    if (await exists(rel)) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await fs.readText(abs(rel)));
      } catch {
        parsed = undefined;
      }
      if (!isRecord(parsed)) {
        // The Kotlin code treats a file that is not a JSON object as absent and replaces it, which loses
        // whatever the user wrote there (decision L1). The file is left as it is.
        skipped.push(rel);
        return;
      }
      existing = parsed;
    }

    const marketplaces = isRecord(existing?.extraKnownMarketplaces)
      ? existing.extraKnownMarketplaces
      : {};
    if (ARS_MARKETPLACE_KEY in marketplaces) {
      skipped.push(rel);
      return;
    }
    const plugins = isRecord(existing?.enabledPlugins) ? existing.enabledPlugins : {};
    const merged = {
      ...existing,
      extraKnownMarketplaces: {
        ...marketplaces,
        [ARS_MARKETPLACE_KEY]: {
          source: { source: 'github', repo: 'Imbad0202/academic-research-skills' },
        },
      },
      enabledPlugins: { ...plugins, [ARS_PLUGIN_KEY]: true },
    };
    await fs.writeFileAtomic(abs(rel), JSON.stringify(merged, null, 4));
    created.push(existing === undefined ? rel : `${rel} (merged ARS plugin config)`);
  };

  await createDir('data');
  await createDir('scripts');
  await createDir('results');
  await createDir('figures');
  await createDir(trimEndChar(manuscriptRoot, '/'));

  await createFile('.acadus/manifest.yaml', MANIFEST_SKELETON);
  await createFile('.acadus/acadus.conf', ACADUS_CONF_TEMPLATE);

  // Registers the bundled ARS plugin (CC-BY-NC-4.0, internal use only).
  await mergeArsClaudeSettings();

  // Teaches coding agents the annotation syntax so their edits keep provenance tracking coherent;
  // CLAUDE.md points them at it.
  await createFile('.claude/skills/acadus/SKILL.md', ACADUS_SKILL_MD);
  await appendFile('CLAUDE.md', ACADUS_CLAUDE_MD_SNIPPET);

  // The manuscript: either the plain skeleton or a bundled venue template.
  const template = paperTemplateFromId(options.paperTemplate ?? PLAIN_TEMPLATE.id);
  if (template === PLAIN_TEMPLATE) {
    await createFile(`${manuscriptRoot}/main.tex`, PLAIN_MAIN_TEX);
  } else {
    for (const file of template.manuscriptFiles) {
      const text = await bundled(`templates/${template.id}/${file}`);
      if (text !== undefined) await createFile(`${manuscriptRoot}/${file}`, text);
    }
    // The CLAUDE.md do's and don'ts snippet and the style skill of this template.
    const snippet = await bundled(`templates/${template.id}/claude-md-snippet.md`);
    if (snippet !== undefined) await appendFile('CLAUDE.md', snippet);
    const skill = await bundled(`templates/${template.id}/SKILL.md`);
    if (skill !== undefined)
      await createFile(`.claude/skills/style-${template.id}/SKILL.md`, skill);
  }

  // acadus.sty, so `\usepackage{acadus}` resolves before the first compile (which also self-heals it).
  const sty = await bundled('latex/acadus.sty');
  if (sty !== undefined) await createFile(`${manuscriptRoot}/acadus.sty`, sty);

  if (options.createExampleProducer === true) {
    await createFile('scripts/example_producer.py', EXAMPLE_PRODUCER_SCRIPT);
  }

  // Runs and caches are always ignored; produced artifacts are committed.
  await appendFile('.gitignore', GITIGNORE_BLOCK);
  if (options.gitignoreArtifacts === true) await appendFile('.gitignore', 'results/\nfigures/\n');

  if (options.appendRequirements !== false) {
    let lines: string[] = [];
    if ((await fs.stat(abs('requirements.txt')))?.type === 'file') {
      lines = splitLines(await fs.readText(abs('requirements.txt')));
    }
    // A line that already names acadus-exp, however it pins it, is left alone.
    if (lines.some((line) => requirementName(line) === 'acadus-exp'))
      skipped.push('requirements.txt');
    else await appendFile('requirements.txt', `${ACADUS_EXP_REQUIREMENT}\n`);
  }

  if (options.initGitIfAbsent === true && !(await exists('.git'))) {
    // The exit code of `git init` is not checked, as in the Kotlin code; a program that cannot start is.
    const result = await runner.run({ argv: ['git', 'init'], cwd: baseDir, timeoutMs: 60_000 });
    if (result.startError === undefined) created.push('.git/ (initialized)');
    else skipped.push('.git/ (init failed)');
  }

  return { created, skipped };
}

/** The result of Initialize Research Project. Kotlin: `ScaffoldReport` in `mcp/ProjectSetupToolset.kt`. */
export interface InitializeReport {
  dryRun: boolean;
  /** With a trailing `/`. */
  manuscriptRoot: string;
  template: string;
  created: string[];
  skipped: string[];
}

/** One template as the template list shows it. Kotlin: `TemplateInfo`. */
export interface TemplateInfo {
  id: string;
  name: string;
  manuscriptFiles: readonly string[];
  current: boolean;
}

/**
 * The completion text of Initialize. The Kotlin plugin reuses the regeneration balloon here and says
 * "Regenerated 0 producers, N artifacts updated" for a scaffold (FIXED, decision L1); this text names what
 * happened.
 */
export function initializeNotificationText(result: ScaffoldResult): string {
  const n = result.created.length;
  return `Initialized the Acadus project: ${n} item${n === 1 ? '' : 's'} created.`;
}

/**
 * The summary of Initialize as the Kotlin dialog "Acadus: Project Initialized" words it: "Created N
 * item(s). Skipped M existing item(s)." or "Nothing to create.".
 */
export function initializeSummaryText(result: ScaffoldResult): string {
  const parts: string[] = [];
  if (result.created.length > 0) parts.push(`Created ${result.created.length} item(s).`);
  if (result.skipped.length > 0) parts.push(`Skipped ${result.skipped.length} existing item(s).`);
  return parts.length > 0 ? parts.join(' ') : 'Nothing to create.';
}

/** The scaffolder as a workspace service: Initialize, its dry run, the template list and the current template. */
export class ProjectScaffolder {
  constructor(private readonly workspace: AcadusWorkspace) {}

  /** Scaffold into the project folder. Kotlin: `ProjectScaffolder.scaffold`. */
  async scaffold(manuscriptRoot: string, options: ScaffoldOptions = {}): Promise<ScaffoldResult> {
    return await scaffoldProject(
      this.workspace.platform,
      this.workspace.root,
      manuscriptRoot,
      options,
    );
  }

  /** What `scaffold` would create, found by scaffolding into a throwaway folder. */
  async dryRun(manuscriptRoot: string, options: ScaffoldOptions = {}): Promise<ScaffoldResult> {
    const { fs } = this.workspace.platform;
    const tmp = await fs.makeTempDir('acadus-scaffold');
    try {
      return await scaffoldProject(this.workspace.platform, tmp, manuscriptRoot, options);
    } finally {
      await fs.remove(tmp, { recursive: true, force: true });
    }
  }

  /**
   * Initialize Research Project without its dialog (the `acadus_initialize_project` tool): the manuscript root
   * is trimmed, an empty one is `paper`, a root with `..` is refused, and an unknown template is an error that
   * lists the valid ids, never a fallback to Plain. A real run records the manuscript root and the template
   * in the workspace and rebuilds the graph; opening the manuscript and compiling is left to the caller.
   */
  async initializeProject(
    request: { manuscriptRoot?: string; template?: string; dryRun?: boolean } & ScaffoldOptions,
  ): Promise<InitializeReport> {
    const templateId = (request.template ?? 'plain').trim().toLowerCase();
    const template = findPaperTemplate(templateId);
    if (!template) {
      throw new ToolError(
        `Unknown template '${request.template ?? ''}'. Use one of ${PAPER_TEMPLATES.map((t) => t.id).join(', ')}.`,
      );
    }
    const trimmed = trimEndChar(
      trimStartChar((request.manuscriptRoot ?? 'paper').trim(), '/'),
      '/',
    );
    const root = trimmed === '' ? 'paper' : trimmed;
    if (root.includes('..'))
      throw new ToolError('The manuscript root must be a folder inside the project.');
    const options: ScaffoldOptions = {
      createExampleProducer: request.createExampleProducer ?? false,
      initGitIfAbsent: request.initGitIfAbsent ?? false,
      appendRequirements: request.appendRequirements ?? true,
      gitignoreArtifacts: request.gitignoreArtifacts ?? false,
      paperTemplate: template.id,
    };
    if (request.dryRun === true) {
      const result = await this.dryRun(root, options);
      return { dryRun: true, manuscriptRoot: `${root}/`, template: template.id, ...result };
    }
    const result = await this.scaffold(root, options);
    const platform = this.workspace.platform;
    await platform.settings.update('acadus.manuscript.root', `${root}/`, 'workspace');
    await platform.state.update('acadus.paperTemplate', template.id);
    await this.workspace.tryGet(ProvenanceGraphServiceKey)?.rebuild();
    return { dryRun: false, manuscriptRoot: `${root}/`, template: template.id, ...result };
  }

  /**
   * The venue template of the project: the recorded one, or, when that is Plain (a fresh clone, or a
   * project that never recorded one), the template whose class or style file the manuscript folder holds.
   * Kotlin: `AcadusProjectSettings.paperTemplate`.
   */
  async currentTemplateId(): Promise<string> {
    const { state, settings, fs } = this.workspace.platform;
    const recorded = state.get('acadus.paperTemplate');
    if (recorded !== PLAIN_TEMPLATE.id) return recorded;
    const manuscriptRoot = settings.get('acadus.manuscript.root').trim();
    const dir = path.resolve(
      this.workspace.root,
      manuscriptRoot === '' ? 'paper/' : manuscriptRoot,
    );
    return (await detectPaperTemplate(fs, dir))?.id ?? recorded;
  }

  /** The bundled templates and which one is current. */
  async listTemplates(): Promise<TemplateInfo[]> {
    const current = await this.currentTemplateId();
    return PAPER_TEMPLATES.map((t) => ({
      id: t.id,
      name: t.displayName,
      manuscriptFiles: t.manuscriptFiles,
      current: t.id === current,
    }));
  }

  async currentTemplate(): Promise<PaperTemplate> {
    return paperTemplateFromId(await this.currentTemplateId());
  }
}

function trimStartChar(text: string, ch: string): string {
  let start = 0;
  while (start < text.length && text[start] === ch) start += 1;
  return text.slice(start);
}

export const ProjectScaffolderKey = serviceKey<ProjectScaffolder>('acadus.scaffold');
