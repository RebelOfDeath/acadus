import path from 'node:path';
import type { FileSystem } from '../contracts/fs';
import { MANIFEST } from './ArtifactManifestParser';

/**
 * Single source of truth for whether a folder is an Acadus project. Kotlin: `engine/AcadusProjectDetector.kt`.
 *
 * - `isEnabled(dir)`: `.acadus/` exists. It is the signal the scaffolder creates first, and what the
 *   Initialize suggestion uses to avoid prompting again.
 * - `hasManifest(dir)`: `.acadus/manifest.yaml` exists. A bare `.acadus/` does not count, since the graph
 *   cache creates one. Background work (graph rebuilds, staleness passes, refreshes on focus) runs only for
 *   folders with a manifest.
 */
export const AcadusProjectDetector = {
  MANIFEST,

  async isEnabled(fs: Pick<FileSystem, 'stat'>, root: string): Promise<boolean> {
    return (await fs.stat(path.join(root, '.acadus'))) !== undefined;
  },

  async hasManifest(fs: Pick<FileSystem, 'stat'>, root: string): Promise<boolean> {
    const stat = await fs.stat(path.join(root, ...MANIFEST.split('/')));
    return stat?.type === 'file';
  },
} as const;
