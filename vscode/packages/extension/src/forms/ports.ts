// The services behind the forms are ported in parallel (C2 manifest writes, C7 scaffolding, Overleaf, Zotero and
// the skill registry). The forms and flows in this folder code against these small interfaces, so none of them
// waits for a merge. Each interface is the part of the Kotlin service that the form's action calls. The shell
// adapts the real service to it. See the report of E5 for the list.
import type { SkillView } from '@acadus/webview-ui/src/forms/types';

/** What the Initialize form needs from the scaffolder: a dry run against the real folder (SUP-02). */
export interface InitializePreviewSource {
  /**
   * The entries the scaffold would report for these options: paths, with ` (appended)` after a path that gets
   * a section added to an existing file. Rejects when the dry run fails; the form then shows
   * "Preview unavailable".
   */
  entries(options: {
    manuscriptRoot: string;
    paperTemplate: string;
    createExampleProducer: boolean;
    initGit: boolean;
    appendRequirements: boolean;
    gitignoreArtifacts: boolean;
  }): Promise<readonly string[]>;
  /** Whether a path relative to the folder exists, without a trailing `/`. */
  exists(path: string): Promise<boolean>;
}

/** C7, Kotlin `SkillRegistryService`. */
export interface SkillRegistryPort {
  list(): Promise<readonly SkillView[]>;
  install(skillId: string): Promise<boolean>;
  uninstall(skillId: string): Promise<boolean>;
}

/** Opens a web address in the user's browser. */
export type OpenExternal = (url: string) => Promise<unknown> | unknown;
