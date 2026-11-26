import path from 'node:path';
import { NO_OPERATION, type Operation } from '../contracts/progress';
import type { AcadusWorkspace } from '../contracts/workspace';
import { resolveSettings } from '../contracts/resolveSettings';
import type { DirChange } from '../migration/DirDiff';
import { TemplateMigrationServiceKey } from '../migration/TemplateMigrationService';
import { ManuscriptLatexKey } from '../references/ManuscriptLatex';
import {
  PAPER_TEMPLATES,
  type PaperTemplate,
  findPaperTemplate,
  paperTemplateFromId,
} from '../scaffold/PaperTemplate';
import { ProjectScaffolderKey, type ScaffoldOptions } from '../scaffold/ProjectScaffolder';
import { skillFromId } from '../skills/SkillRegistry';
import { SkillRegistryServiceKey } from '../skills/SkillRegistryService';
import type { McpSession } from './McpSession';
import { rebuildGraphIfRegistered } from './rebuildSafely';
import { relativize, requireAcadusProject, toolError } from './support';
import { isCancellation } from '../contracts/cancellation';

/** Kotlin: `TemplateInfo`. */
export interface TemplateInfo {
  id: string;
  name: string;
  manuscriptFiles: string[];
  current: boolean;
}

/** Kotlin: `TemplateList`. */
export interface TemplateList {
  templates: TemplateInfo[];
}

/** Kotlin: `ScaffoldReport`. */
export interface ScaffoldReport {
  dryRun: boolean;
  manuscriptRoot: string;
  template: string;
  created: string[];
  skipped: string[];
}

/** Kotlin: `MigrationFileChange`. */
export interface MigrationFileChange {
  path: string;
  /** `added`, `removed` or `modified`. */
  change: string;
  /** Project-relative path of the file in the real manuscript, or `null` when it is not there. */
  currentFile: string | null;
  /** Project-relative path of the proposed file in the shadow copy, or `null` when it is not there. */
  proposedFile: string | null;
}

/** Kotlin: `MigrationProposal`. */
export interface MigrationProposal {
  from: string;
  to: string;
  compileSucceeded: boolean;
  compileErrorSummary: string | null;
  claudeSummary: string;
  infrastructureChanges: MigrationFileChange[];
  contentChanges: MigrationFileChange[];
  note: string;
}

/** Kotlin: `MigrationOutcome`. */
export interface MigrationOutcome {
  applied: boolean;
  template: string;
  acceptedFiles: string[];
  keptFiles: string[];
}

/** Kotlin: `SkillInfo`. */
export interface SkillInfo {
  id: string;
  name: string;
  summary: string;
  installed: boolean;
  source: string | null;
  license: string | null;
}

/** Kotlin: `SkillList`. */
export interface SkillList {
  skills: SkillInfo[];
}

/** What `acadus_initialize_project` takes besides the folder and the template. */
export interface InitializeOptions {
  createExampleProducer: boolean;
  initGit: boolean;
  appendRequirements: boolean;
  gitignoreArtifacts: boolean;
}

/**
 * Initialize Research Project, Change Paper Template and the Skill Registry, without their dialogs. The
 * pending migration lives in the session. Kotlin: `ProjectSetupOps` in `mcp/ProjectSetupToolset.kt`.
 */
export class ProjectSetupOps {
  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly session: McpSession,
  ) {}

  private get migrations() {
    return this.workspace.get(TemplateMigrationServiceKey);
  }

  async templates(): Promise<TemplateList> {
    const list = await this.workspace.get(ProjectScaffolderKey).listTemplates();
    return {
      templates: list.map((t) => ({
        id: t.id,
        name: t.name,
        manuscriptFiles: [...t.manuscriptFiles],
        current: t.current,
      })),
    };
  }

  /**
   * Scaffold the project, or with `dryRun` scaffold into a throwaway folder and report what would be
   * created. An unknown template is an error that lists the valid ids, never a fallback to Plain. A real run
   * records the manuscript root and template, rebuilds the graph and starts a compile (Kotlin also opens the
   * manuscript in the editor, which the host does).
   */
  async initialize(
    manuscriptRoot: string,
    template: string,
    options: InitializeOptions,
    dryRun: boolean,
  ): Promise<ScaffoldReport> {
    const scaffold: ScaffoldOptions & {
      manuscriptRoot: string;
      template: string;
      dryRun: boolean;
    } = {
      manuscriptRoot,
      template,
      dryRun,
      createExampleProducer: options.createExampleProducer,
      initGitIfAbsent: options.initGit,
      appendRequirements: options.appendRequirements,
      gitignoreArtifacts: options.gitignoreArtifacts,
    };
    const report = await this.workspace.get(ProjectScaffolderKey).initializeProject(scaffold);
    if (!dryRun) {
      await rebuildGraphIfRegistered(this.workspace);
      // As after the dialog: get a PDF compiling. The compile runs in the background.
      void this.workspace.tryGet(ManuscriptLatexKey)?.compileNow?.();
    }
    return {
      dryRun: report.dryRun,
      manuscriptRoot: report.manuscriptRoot,
      template: report.template,
      created: report.created,
      skipped: report.skipped,
    };
  }

  /** The checks `prepareMigration` makes before it does anything, so the handler can ask the user only for a call that can run. */
  async checkCanPrepare(toTemplateId: string): Promise<void> {
    await requireAcadusProject(this.workspace);
    this.template(toTemplateId);
  }

  async prepareMigration(
    toTemplateId: string,
    allowUncommittedChanges: boolean,
    operation: Operation = NO_OPERATION,
  ): Promise<MigrationProposal> {
    await requireAcadusProject(this.workspace);
    const baseDir = this.workspace.root;
    const from = paperTemplateFromId(
      await this.workspace.get(ProjectScaffolderKey).currentTemplateId(),
    );
    const to = this.template(toTemplateId);
    if (to.id === from.id) toolError(`The manuscript already uses the ${to.displayName} template.`);
    const pending = this.session.migration;
    if (pending)
      toolError(`A migration to ${pending.to.id} is already pending; apply or discard it first.`);

    const git = await this.migrations.checkGitStatus(baseDir);
    if (git.isRepo && !git.isClean && !allowUncommittedChanges) {
      toolError(
        `There are ${git.changedFiles.length} uncommitted change(s). Applying a migration overwrites manuscript ` +
          'files, so commit first, or pass allowUncommittedChanges=true if the user agreed to proceed.',
      );
    }

    const manuscriptRoot = resolveSettings((key) =>
      this.workspace.platform.settings.get(key),
    ).manuscriptRoot.replace(/\/+$/, '');
    let preview;
    try {
      preview = await this.migrations.prepareMigration(
        baseDir,
        manuscriptRoot,
        from,
        to,
        operation,
      );
    } catch (error) {
      if (isCancellation(error)) throw error;
      return toolError(
        `Template migration failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    this.session.migration = { preview, from, to };

    const describe = async (change: DirChange): Promise<MigrationFileChange> => {
      const parts = change.path.split('/');
      const fs = this.workspace.platform.fs;
      const currentPath = path.join(preview.realManuscriptDir, ...parts);
      const proposedPath = path.join(preview.shadowManuscriptDir, ...parts);
      const [current, proposed] = await Promise.all([
        fs.stat(currentPath).then((s) => s !== undefined),
        fs.stat(proposedPath).then((s) => s !== undefined),
      ]);
      return {
        path: change.path,
        change: change.kind,
        currentFile: current ? await relativize(this.workspace, currentPath) : null,
        proposedFile: proposed ? await relativize(this.workspace, proposedPath) : null,
      };
    };
    const infra = this.migrations.infraChanges(preview);
    const infraPaths = new Set(infra.map((c) => c.path));
    return {
      from: from.id,
      to: to.id,
      compileSucceeded: preview.compileSucceeded,
      compileErrorSummary: preview.compileErrorSummary,
      claudeSummary: preview.claudeSummary,
      infrastructureChanges: await Promise.all(infra.map(describe)),
      contentChanges: await Promise.all(
        preview.changes.filter((c) => !infraPaths.has(c.path)).map(describe),
      ),
      note:
        'Diff currentFile against proposedFile to review each content change, then call ' +
        'acadus_apply_template_migration (infrastructure files are always applied) or acadus_discard_template_migration.',
    };
  }

  async applyMigration(
    acceptAll: boolean,
    acceptPaths: readonly string[],
    rejectPaths: readonly string[],
  ): Promise<MigrationOutcome> {
    const pending =
      this.session.migration ??
      toolError('No template migration is pending; call acadus_prepare_template_migration first.');
    const candidates = new Map(
      (await this.migrations.contentCandidates(pending.preview)).map((c) => [c.path, c]),
    );
    const unknown = [...acceptPaths, ...rejectPaths].find((path) => !candidates.has(path));
    if (unknown !== undefined) {
      toolError(
        `'${unknown}' is not one of the migration's content changes: ${[...candidates.keys()].join(', ')}`,
      );
    }
    const accepted = [...candidates.keys()].filter((path) =>
      acceptAll ? !rejectPaths.includes(path) : acceptPaths.includes(path),
    );
    // Accepted paths take the proposed content (null deletes); everything else is left as it is.
    const results = new Map<string, string | null>(
      accepted.map((path) => [path, candidates.get(path)?.incomingContent ?? null]),
    );
    await this.migrations.applyPartial(this.workspace.root, pending.preview, results, pending.to);
    this.session.migration = undefined;
    await rebuildGraphIfRegistered(this.workspace);
    return {
      applied: true,
      template: pending.to.id,
      acceptedFiles: accepted,
      keptFiles: [...candidates.keys()].filter((path) => !accepted.includes(path)),
    };
  }

  async discardMigration(): Promise<MigrationOutcome> {
    const pending = this.session.migration ?? toolError('No template migration is pending.');
    await this.migrations.discardMigration(pending.preview);
    this.session.migration = undefined;
    return { applied: false, template: pending.from.id, acceptedFiles: [], keptFiles: [] };
  }

  async skills(): Promise<SkillList> {
    const statuses = await this.workspace.get(SkillRegistryServiceKey).listSkills();
    return {
      skills: statuses.map(({ skill, installed }) => ({
        id: skill.id,
        name: skill.displayName,
        summary: skill.summary,
        installed,
        source: skill.sourceUrl,
        license: skill.license,
      })),
    };
  }

  async installSkill(id: string, install: boolean): Promise<SkillList> {
    const skill =
      skillFromId(id) ?? toolError(`Unknown skill '${id}'. acadus_list_skills lists them.`);
    const registry = this.workspace.get(SkillRegistryServiceKey);
    const ok = install ? await registry.install(skill) : await registry.uninstall(skill);
    if (!ok) toolError(`Could not ${install ? 'install' : 'uninstall'} '${id}'.`);
    return await this.skills();
  }

  private template(id: string): PaperTemplate {
    return (
      findPaperTemplate(id.trim().toLowerCase()) ??
      toolError(
        `Unknown template '${id}'. Use one of ${PAPER_TEMPLATES.map((t) => t.id).join(', ')}.`,
      )
    );
  }
}
