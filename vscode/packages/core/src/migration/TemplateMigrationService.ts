import path from 'node:path';
import {
  AgentServiceKey,
  type AcadusWorkspace,
  NO_OPERATION,
  type Operation,
  type ReviewRequest,
  type ReviewResult,
  serviceKey,
} from '../contracts';
import { PromptTemplates, TEMPLATE_MIGRATION_RECONCILE } from '../agents/PromptTemplates';
import { type ManuscriptCompileResult, ManuscriptLatexKey } from '../references/ManuscriptLatex';
import {
  INFRASTRUCTURE_FILES,
  PAPER_TEMPLATES,
  type PaperTemplate,
  PLAIN_TEMPLATE,
} from '../scaffold/PaperTemplate';
import { ensureGitignoreEntry } from '../scaffold/gitignore';
import { type DirChange, diffSnapshots, snapshotDir } from './DirDiff';

const CLAUDE_TIMEOUT_MS = 300_000;
const SHADOW_ENTRY = '.acadus/migration-shadow/';

/** Uncommitted changes in a project folder. Kotlin: `TemplateMigrationService.GitStatus`. */
export interface GitStatus {
  isRepo: boolean;
  isClean: boolean;
  changedFiles: string[];
}

/** The preview of a migration: a shadow copy of the manuscript and what differs from the real one. Kotlin: `MigrationPreview`. */
export interface MigrationPreview {
  /** `.acadus/migration-shadow/manuscript`. */
  shadowManuscriptDir: string;
  realManuscriptDir: string;
  /** Added, removed and modified files, sorted by path. */
  changes: DirChange[];
  compileSucceeded: boolean;
  compileErrorSummary: string | null;
  /** What the agent said, or why it did not run or finish. Named `claudeSummary` in Kotlin. */
  claudeSummary: string;
}

/** A content file the migration changed, for the per-hunk review. Kotlin: `DiffCandidate`. `null` means the file does not exist on that side. */
export interface MigrationCandidate {
  path: string;
  currentContent: string | null;
  incomingContent: string | null;
}

async function readTextOrNull(
  fs: AcadusWorkspace['platform']['fs'],
  file: string,
): Promise<string | null> {
  try {
    return await fs.readText(file);
  } catch {
    return null;
  }
}

/**
 * Migrates a manuscript from one bundled paper template to another, for example to resubmit to another
 * venue. It never touches the real manuscript directly: it builds a shadow copy, swaps the venue-specific
 * class and style files mechanically, has an agent reconcile the real content (`main.tex` and what it
 * includes) against the new venue's conventions, and compile-checks the result. The caller reviews the
 * content changes per hunk before {@link applyPartial} writes anything back; the venue files are applied
 * without review. Kotlin: `TemplateMigrationService`.
 */
export class TemplateMigrationService {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get platform() {
    return this.workspace.platform;
  }

  /** Uncommitted and untracked changes in `baseDir`, or a clean result when there is no repository or git cannot run. */
  async checkGitStatus(baseDir: string): Promise<GitStatus> {
    const clean: GitStatus = { isRepo: false, isClean: true, changedFiles: [] };
    if ((await this.platform.fs.lstat(path.join(baseDir, '.git'))) === undefined) return clean;
    const result = await this.platform.process.run({
      argv: ['git', 'status', '--porcelain'],
      cwd: baseDir,
      timeoutMs: 60_000,
    });
    if (result.startError !== undefined || result.timedOut) return clean;
    const files = result.stdout.split(/\r\n|\n|\r/).filter((line) => line.trim() !== '');
    return { isRepo: true, isClean: files.length === 0, changedFiles: files };
  }

  private shadowRoot(baseDir: string): string {
    return path.join(baseDir, '.acadus', 'migration-shadow');
  }

  /**
   * Build and reconcile a shadow copy of the manuscript. Nothing in `baseDir` outside
   * `.acadus/migration-shadow/` changes. Rejects when a step fails (a missing manuscript folder, a file
   * system error) or the operation is cancelled; the Kotlin method returns a `Result`.
   */
  async prepareMigration(
    baseDir: string,
    manuscriptRoot: string,
    fromTemplate: PaperTemplate,
    toTemplate: PaperTemplate,
    operation: Operation = NO_OPERATION,
  ): Promise<MigrationPreview> {
    const { fs } = this.platform;
    await ensureGitignoreEntry(fs, path.join(baseDir, '.gitignore'), SHADOW_ENTRY);
    const realDir = path.join(baseDir, manuscriptRoot);
    const shadowParent = this.shadowRoot(baseDir);
    await fs.remove(shadowParent, { recursive: true, force: true }); // one preview at a time
    const shadowDir = path.join(shadowParent, 'manuscript');
    await fs.mkdir(shadowDir);

    operation.progress.report({ message: 'Copying manuscript...' });
    await fs.copy(realDir, shadowDir, { recursive: true });

    operation.progress.report({
      message: `Swapping ${fromTemplate.displayName} files for ${toTemplate.displayName}...`,
    });
    await this.swapInfraFiles(shadowDir, toTemplate);

    operation.progress.report({
      message: `Asking Claude Code to reconcile main.tex for ${toTemplate.displayName}...`,
    });
    const claudeSummary = await this.reconcileWithAgent(shadowDir, toTemplate, operation);

    // Snapshot before compiling: the diff must show what the migration did (the swap and the
    // reconciliation), not the build files the check compile leaves next to main.tex.
    const before = await snapshotDir(fs, realDir);
    const after = await snapshotDir(fs, shadowDir);

    operation.progress.report({ message: 'Compiling migrated manuscript...' });
    const latex = this.workspace.tryGet(ManuscriptLatexKey);
    let compileResult: ManuscriptCompileResult | undefined;
    try {
      // The compile is of main.tex whatever the project's root document setting says.
      compileResult = await latex?.compile?.('main.tex', shadowDir, operation);
    } catch {
      compileResult = undefined;
    }

    return {
      shadowManuscriptDir: shadowDir,
      realManuscriptDir: realDir,
      changes: diffSnapshots(before, after),
      compileSucceeded: compileResult?.success === true,
      compileErrorSummary: compileResult?.errors[0]?.message ?? null,
      claudeSummary,
    };
  }

  /**
   * Remove the venue files of every other bundled template that are present in `shadowDir` (not only the
   * recorded "from" template's, which may be stale) and add the target's, leaving content files alone.
   */
  private async swapInfraFiles(shadowDir: string, to: PaperTemplate): Promise<void> {
    const { fs } = this.platform;
    for (const template of PAPER_TEMPLATES) {
      if (template === to) continue;
      for (const file of template.manuscriptFiles) {
        if (!INFRASTRUCTURE_FILES.has(file)) continue;
        await fs.remove(path.join(shadowDir, file), { force: true });
      }
    }
    for (const file of to.manuscriptFiles) {
      if (!INFRASTRUCTURE_FILES.has(file)) continue;
      const text = await this.bundled(`templates/${to.id}/${file}`);
      if (text !== undefined) await fs.writeFile(path.join(shadowDir, file), text);
    }
  }

  private async bundled(relative: string): Promise<string | undefined> {
    try {
      return await this.platform.resources.readText(relative);
    } catch {
      return undefined;
    }
  }

  /**
   * Run the agent on the shadow copy as a `template-migration` agentic job with the edit-workspace profile,
   * pointed only at the shadow folder so the real manuscript is never at risk. Returns the summary the review
   * shows.
   */
  private async reconcileWithAgent(
    shadowDir: string,
    toTemplate: PaperTemplate,
    operation: Operation,
  ): Promise<string> {
    if (toTemplate === PLAIN_TEMPLATE) {
      return 'Target is the plain template (no venue conventions) — nothing for Claude Code to reconcile.';
    }
    const skill = (await this.bundled(`templates/${toTemplate.id}/SKILL.md`)) ?? '';
    const referenceMainTex = (await this.bundled(`templates/${toTemplate.id}/main.tex`)) ?? '';

    const template = await new PromptTemplates(this.platform.resources).load(
      TEMPLATE_MIGRATION_RECONCILE,
    );
    const prompt = template.render({
      template: toTemplate.displayName,
      skill,
      referenceMainTex,
    });

    const result = await this.workspace.get(AgentServiceKey).run(
      {
        role: 'template-migration',
        kind: 'agentic',
        prompt,
        promptTemplate: template.ref,
        workspace: shadowDir,
        permissions: { profile: 'edit-workspace', allowedTools: [], deniedTools: [] },
        limits: { timeoutMs: CLAUDE_TIMEOUT_MS },
      },
      operation,
    );
    switch (result.status) {
      case 'succeeded':
        return result.text.trim() === ''
          ? 'Claude Code finished with no summary text.'
          : result.text;
      case 'timed_out':
        return `Claude Code timed out after ${CLAUDE_TIMEOUT_MS}ms — main.tex may be partially reconciled. Review the diff carefully.`;
      case 'cancelled':
        return 'Claude Code was cancelled — main.tex may be partially reconciled. Review the diff carefully.';
      default:
        return `Claude Code did not finish: ${result.error ?? 'null'}`;
    }
  }

  /**
   * The changes in `preview` that are venue infrastructure (class, style and `.bst` files, template
   * boilerplate): always applied, since they are a deterministic result of the template choice.
   */
  infraChanges(preview: MigrationPreview): DirChange[] {
    return preview.changes.filter((c) => INFRASTRUCTURE_FILES.has(c.path));
  }

  /**
   * The content files the agent could have touched: `main.tex`, `references.bib` and any other manuscript
   * file (a section in its own `.tex` file) that is not a known template file. They go through the review.
   */
  async contentCandidates(preview: MigrationPreview): Promise<MigrationCandidate[]> {
    const { fs } = this.platform;
    const candidates: MigrationCandidate[] = [];
    for (const change of preview.changes) {
      if (INFRASTRUCTURE_FILES.has(change.path)) continue;
      const parts = change.path.split('/');
      candidates.push({
        path: change.path,
        currentContent: await readTextOrNull(fs, path.join(preview.realManuscriptDir, ...parts)),
        incomingContent: await readTextOrNull(fs, path.join(preview.shadowManuscriptDir, ...parts)),
      });
    }
    return candidates;
  }

  /** The review of the content changes: the current text as `current`, the migrated text as `incoming`. Paths are relative to the manuscript folder. */
  async reviewRequest(
    preview: MigrationPreview,
    toTemplate: PaperTemplate,
  ): Promise<ReviewRequest> {
    return {
      title: `Change paper template to ${toTemplate.displayName}`,
      summary: preview.claudeSummary,
      files: (await this.contentCandidates(preview)).map((c) => ({
        path: c.path,
        current: c.currentContent,
        incoming: c.incomingContent,
      })),
      applyLabel: 'Apply Selected Changes',
      discardLabel: 'Discard',
    };
  }

  /** The `applyPartial` argument a finished review stands for: path to final content (`null` deletes). */
  static contentResultsFromReview(result: ReviewResult): Map<string, string | null> {
    return new Map(result.files.map((file) => [file.path, file.content]));
  }

  /**
   * Apply the reviewed migration: the venue files unconditionally, then `contentResults` for the content
   * files the user reviewed (a path with text is written when it differs, `null` deletes, a path that is not
   * in the map is left alone), then the style skill and the `CLAUDE.md` snippet, the recorded template, and
   * the removal of the shadow copy. Starts a compile of the manuscript when the LaTeX engine provides one.
   */
  async applyPartial(
    baseDir: string,
    preview: MigrationPreview,
    contentResults: ReadonlyMap<string, string | null> | Readonly<Record<string, string | null>>,
    toTemplate: PaperTemplate,
  ): Promise<void> {
    const { fs } = this.platform;
    for (const change of this.infraChanges(preview)) {
      const parts = change.path.split('/');
      const real = path.join(preview.realManuscriptDir, ...parts);
      const shadow = path.join(preview.shadowManuscriptDir, ...parts);
      if (change.kind === 'removed') {
        await fs.remove(real, { force: true });
      } else {
        await fs.writeFile(real, await fs.readFile(shadow));
      }
    }

    const results: [string, string | null][] =
      contentResults instanceof Map
        ? Array.from((contentResults as ReadonlyMap<string, string | null>).entries())
        : Object.entries(contentResults as Record<string, string | null>);
    for (const [relative, content] of results) {
      const real = path.join(preview.realManuscriptDir, ...relative.split('/'));
      if (content === null) {
        await fs.remove(real, { force: true });
      } else if ((await readTextOrNull(fs, real)) !== content) {
        await fs.writeFile(real, content);
      }
    }

    await this.swapStyleSkillAndClaudeSnippet(baseDir, toTemplate);

    await this.platform.state.update('acadus.paperTemplate', toTemplate.id);

    await this.discardMigration(preview);

    await this.workspace.tryGet(ManuscriptLatexKey)?.compileNow?.();
  }

  /** Discard a preview without touching the real manuscript: the whole `.acadus/migration-shadow/` folder goes. */
  async discardMigration(preview: MigrationPreview): Promise<void> {
    await this.platform.fs.remove(path.dirname(preview.shadowManuscriptDir), {
      recursive: true,
      force: true,
    });
  }

  /**
   * Does not trust the recorded "from" template: the template setting defaults to plain and was never set
   * for a project scaffolded before it existed, so a stale value would leave a mismatched skill and snippet
   * behind. This scans the disk for any bundled template's style skill and snippet other than the target's
   * and removes them. In `CLAUDE.md` a snippet is removed only when it matches byte for byte (after trim); a
   * hand-edited one stays and the new snippet is added next to it.
   */
  private async swapStyleSkillAndClaudeSnippet(baseDir: string, to: PaperTemplate): Promise<void> {
    const { fs } = this.platform;
    const skillsDir = path.join(baseDir, '.claude', 'skills');
    let entries: { name: string; type: string }[];
    try {
      entries = await fs.readDir(skillsDir);
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      const isDirectory =
        entry.type === 'directory' ||
        (entry.type === 'symlink' &&
          (await fs.stat(path.join(skillsDir, entry.name)))?.type === 'directory');
      if (isDirectory && entry.name.startsWith('style-') && entry.name !== `style-${to.id}`) {
        await fs.remove(path.join(skillsDir, entry.name), { recursive: true, force: true });
      }
    }
    if (to !== PLAIN_TEMPLATE) {
      const skill = await this.bundled(`templates/${to.id}/SKILL.md`);
      if (skill !== undefined) {
        await fs.writeFile(path.join(skillsDir, `style-${to.id}`, 'SKILL.md'), skill);
      }
    }

    const claudeMd = path.join(baseDir, 'CLAUDE.md');
    const existing = await readTextOrNull(fs, claudeMd);
    if (existing === null && to === PLAIN_TEMPLATE) return; // nothing on disk to clean, nothing to add
    let text = existing ?? '';

    for (const candidate of PAPER_TEMPLATES) {
      if (candidate === to || candidate === PLAIN_TEMPLATE) continue;
      const snippet = (
        await this.bundled(`templates/${candidate.id}/claude-md-snippet.md`)
      )?.trim();
      if (snippet !== undefined && snippet !== '' && text.includes(snippet)) {
        text = text.replaceAll(`\n${snippet}`, '').replaceAll(snippet, '');
      }
    }
    if (to !== PLAIN_TEMPLATE) {
      const newSnippet = (await this.bundled(`templates/${to.id}/claude-md-snippet.md`))?.trim();
      if (newSnippet !== undefined && newSnippet !== '' && !text.includes(newSnippet)) {
        text = `${text.trimEnd()}\n\n${newSnippet}\n`;
      }
    }
    await fs.writeFile(claudeMd, text);
  }
}

export const TemplateMigrationServiceKey = serviceKey<TemplateMigrationService>(
  'acadus.migration.templates',
);
