import path from 'node:path';
import {
  type FileSystem,
  resourceSegments,
  type ResourceEntry,
  type Resources,
} from '../contracts';
import { NodeFileSystem } from './NodeFileSystem';

/** {@link Resources} over a folder on disk. `root` is the folder that holds `templates/`, `prompts/` and the rest. */
export class DirectoryResources implements Resources {
  constructor(
    private readonly root: string,
    private readonly fs: FileSystem = new NodeFileSystem(),
  ) {}

  path(relative: string): string {
    return path.join(this.root, ...resourceSegments(relative));
  }

  async readText(relative: string): Promise<string> {
    return await this.fs.readText(this.path(relative));
  }

  async list(relativeDir: string): Promise<ResourceEntry[]> {
    const entries = await this.fs.readDir(this.path(relativeDir));
    return entries
      .map((e) => ({ name: e.name, type: e.type }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }
}
