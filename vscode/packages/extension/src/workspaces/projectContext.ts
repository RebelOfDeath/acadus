import * as path from 'node:path';

/** What the context keys need to know about one workspace folder. Plain data, no editor types. */
export interface FolderFacts {
  /** Absolute native path of the folder. */
  readonly root: string;
  /** The folder has a `.acadus` directory (any content). */
  readonly hasAcadusDir: boolean;
  /** The folder has `.acadus/manifest.yaml`. */
  readonly hasManifest: boolean;
  readonly citationsMode: 'claude-cli' | 'local-scripts' | 'off';
  readonly citationsClaudeExecutable: string;
  readonly citationsCheckoutPath: string;
  readonly overleafRemoteUrl: string;
  /** The runner that applies to the folder (`acadus.runner.kind` over `acadus.runner.default`). */
  readonly runner: 'acadus-exp' | 'built-in';
  /** `acadus.manuscript.root`, already resolved (blank reads as `paper/`). */
  readonly manuscriptRoot: string;
}

/** Context keys that the shell computes from folder facts. Keys the services own (`acadus.kb*`) are set elsewhere. */
export interface ProjectContextKeys {
  'acadus.hasManifest': boolean;
  'acadus.hasAcadusDir': boolean;
  'acadus.arsConfigured': boolean;
  'acadus.overleafConnected': boolean;
  'acadus.runnerIsExp': boolean;
  'acadus.manuscriptRootPaths': string[];
}

/** Citation checking can run: the mode is not `off` and the program or checkout it needs is set (adapters/ArsAdapter.kt). */
export function arsConfigured(facts: FolderFacts): boolean {
  switch (facts.citationsMode) {
    case 'off':
      return false;
    case 'claude-cli':
      return facts.citationsClaudeExecutable.trim().length > 0;
    case 'local-scripts':
      return facts.citationsCheckoutPath.trim().length > 0;
  }
}

/** The absolute path of the manuscript root folder, without a trailing separator. */
export function manuscriptRootPath(facts: Pick<FolderFacts, 'root' | 'manuscriptRoot'>): string {
  const trimmed = facts.manuscriptRoot.trim().replace(/^[\\/]+|[\\/]+$/g, '');
  return path.resolve(facts.root, trimmed.length > 0 ? trimmed : 'paper');
}

/**
 * The keys for `when` clauses, over every workspace folder of the window: a key is true when it holds for
 * any folder. Cheap on purpose (no file access); recomputed on folder, file and settings events, never per
 * keystroke.
 */
export function computeContextKeys(folders: readonly FolderFacts[]): ProjectContextKeys {
  const tracked = folders.filter((folder) => folder.hasManifest);
  return {
    'acadus.hasManifest': tracked.length > 0,
    'acadus.hasAcadusDir': folders.some((folder) => folder.hasAcadusDir),
    'acadus.arsConfigured': tracked.some(arsConfigured),
    'acadus.overleafConnected': tracked.some(
      (folder) => folder.overleafRemoteUrl.trim().length > 0,
    ),
    'acadus.runnerIsExp': tracked.some((folder) => folder.runner === 'acadus-exp'),
    'acadus.manuscriptRootPaths': tracked.map(manuscriptRootPath),
  };
}
