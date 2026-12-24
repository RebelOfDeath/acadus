import path from 'node:path';
import { AgentRoleResolver } from '../agents/AgentRoleResolver';
import { AcadusConfigKey } from '../config';
import { type AcadusWorkspace, resolveSettings, serviceKey } from '../contracts';
import { AcadusExpKey } from '../exp/AcadusExpCli';
import { resolveKbExecutable } from '../kb/AcadusKbCli';
import { KnowledgeBaseServiceKey } from '../kb/KnowledgeBaseService';
import { LaTeXProjectServiceKey } from '../latex/LaTeXProjectService';
import { TexFilesKey } from '../latex/TexFiles';
import { OverleafSyncServiceKey } from '../overleaf/OverleafSyncService';
import { BibSyncServiceKey } from '../references/BibSyncService';
import { projectBibFiles } from '../references/projectBibFiles';
import { RULES_PATH } from '../rules/RuleStore';
import {
  type FeatureState,
  featureState,
  loadSetupCatalogue,
  type SetupCatalogue,
  type SetupFact,
  type SetupFeature,
} from './catalogue';

/** The text of a manuscript that uses tracked values or figures. */
const TRACKED_TEXT = /\\usepackage(\[[^\]]*\])?\{acadus\}|\\acadusvalue\b|%\s*acadus:figure\b/;

export interface FeatureStatus {
  readonly feature: SetupFeature;
  readonly state: FeatureState;
}

export interface SetupStatus {
  readonly catalogue: SetupCatalogue;
  readonly features: readonly FeatureStatus[];
}

/** The manuscript a folder already has. */
export interface FoundManuscript {
  /** Project-relative folder with `/`, `.` for the project folder itself. */
  readonly root: string;
  /** Project-relative path of the root document. */
  readonly document: string;
}

/**
 * What Acadus can do in a folder and what each part still needs. It only looks: no file is written, no
 * process is started, and a folder that is no Acadus project works the same. Kotlin: `SetupService`.
 */
export class SetupService {
  private catalogue: Promise<SetupCatalogue> | undefined;

  constructor(private readonly workspace: AcadusWorkspace) {}

  /** The list of features and the state of each, in the order of the list. */
  async status(): Promise<SetupStatus> {
    this.catalogue ??= loadSetupCatalogue(this.workspace.platform.resources);
    const [catalogue, facts] = await Promise.all([this.catalogue, this.facts()]);
    return {
      catalogue,
      features: catalogue.features.map((feature) => ({
        feature,
        state: featureState(catalogue, feature, facts),
      })),
    };
  }

  /** Everything that holds now. A check that fails counts as "does not hold". */
  async facts(): Promise<ReadonlySet<SetupFact>> {
    const checks: Record<SetupFact, () => Promise<boolean>> = {
      project: () => this.isFile('.acadus', 'manifest.yaml'),
      'tracked-manuscript': () => this.isManuscriptTracked(),
      manuscript: async () => (await this.workspace.get(TexFilesKey).all()).length > 0,
      bibliography: () => this.hasBibliography(),
      latex: () => this.hasLatex(),
      'acadus-kb': () => this.hasKbTool(),
      'knowledge-base': async () => await this.workspace.get(KnowledgeBaseServiceKey).isPresent(),
      'acadus-exp': async () => (await this.workspace.get(AcadusExpKey).resolve()) !== undefined,
      experiments: () => this.hasExperiments(),
      overleaf: () => Promise.resolve(this.workspace.get(OverleafSyncServiceKey).isConfigured()),
      rewriter: () => this.hasRewriter(),
      rules: () => this.isFile(...RULES_PATH.split('/')),
    };
    const facts = new Set<SetupFact>();
    await Promise.all(
      (Object.keys(checks) as SetupFact[]).map(async (fact) => {
        if (await checks[fact]().catch(() => false)) facts.add(fact);
      }),
    );
    return facts;
  }

  /** The folder of the manuscript that is already in the project, found by its root document. */
  async findManuscript(): Promise<FoundManuscript | undefined> {
    const file = await this.workspace.get(LaTeXProjectServiceKey).findRootDocument();
    const document = file === undefined ? undefined : this.workspace.relativeOf(file);
    if (document === undefined) return undefined;
    return { root: path.posix.dirname(document), document };
  }

  private async isFile(...segments: string[]): Promise<boolean> {
    const stat = await this.workspace.platform.fs.stat(this.workspace.resolve(...segments));
    return stat?.type === 'file';
  }

  private async isManuscriptTracked(): Promise<boolean> {
    const { fs } = this.workspace.platform;
    const files = await this.workspace.get(TexFilesKey).all();
    for (const dir of new Set(files.map((file) => path.dirname(file)))) {
      if ((await fs.stat(path.join(dir, 'acadus.sty')))?.type === 'file') return true;
    }
    for (const file of files) {
      if (TRACKED_TEXT.test(await fs.readText(file).catch(() => ''))) return true;
    }
    return false;
  }

  private async hasBibliography(): Promise<boolean> {
    if ((await this.workspace.get(BibSyncServiceKey).bibliographyFiles()).length > 0) return true;
    return (await projectBibFiles(this.workspace)).length > 0;
  }

  private async hasLatex(): Promise<boolean> {
    const { process, settings } = this.workspace.platform;
    return (await process.findExecutable(settings.get('acadus.latex.engine'))) !== undefined;
  }

  private async hasKbTool(): Promise<boolean> {
    const { process, env, settings } = this.workspace.platform;
    const configured = resolveSettings((key) => settings.get(key)).knowledgeBaseExecutable;
    return (await resolveKbExecutable(process, env, configured)) !== undefined;
  }

  private async hasExperiments(): Promise<boolean> {
    const dir = this.workspace.resolve('.acadus', 'experiments');
    const entries = await this.workspace.platform.fs.readDir(dir).catch(() => []);
    return entries.some((entry) => /\.ya?ml$/.test(entry.name));
  }

  private async hasRewriter(): Promise<boolean> {
    const { settings, process } = this.workspace.platform;
    const resolved = resolveSettings((key) => settings.get(key));
    const config = this.workspace.get(AcadusConfigKey);
    switch (await new AgentRoleResolver(this.workspace).rewriteBackend()) {
      case 'claude-cli': {
        const program = await config.resolveClaudeCliPath(resolved.claudeCliExecutable);
        return program !== '' && (await process.findExecutable(program)) !== undefined;
      }
      case 'http':
        return (
          (await config.resolveHttpBaseUrl(settings.get('acadus.ai.http.baseUrl'))).trim() !== ''
        );
      default:
        return false;
    }
  }
}

export const SetupServiceKey = serviceKey<SetupService>('acadus.setup');
