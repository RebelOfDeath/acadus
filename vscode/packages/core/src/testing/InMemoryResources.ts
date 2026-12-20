import path from 'node:path';
import { resourceSegments, type ResourceEntry, type Resources } from '../contracts';
import { DirectoryResources } from '../node/DirectoryResources';

function missing(relative: string): Error {
  return Object.assign(new Error(`ENOENT: no such resource, '${relative}'`), { code: 'ENOENT' });
}

/**
 * {@link Resources} from a map of resource path to text, for tests that need a few files. `path()` returns a
 * path under a made-up root, which does not exist on disk.
 */
export class InMemoryResources implements Resources {
  private readonly files = new Map<string, string>();

  constructor(
    files: Record<string, string> = {},
    private readonly root = path.resolve('/acadus-test-resources'),
  ) {
    for (const [key, text] of Object.entries(files))
      this.files.set(resourceSegments(key).join('/'), text);
  }

  path(relative: string): string {
    return path.join(this.root, ...resourceSegments(relative));
  }

  async readText(relative: string): Promise<string> {
    const text = this.files.get(resourceSegments(relative).join('/'));
    if (text === undefined) throw missing(relative);
    return text;
  }

  async list(relativeDir: string): Promise<ResourceEntry[]> {
    const prefix = resourceSegments(relativeDir).join('/');
    const base = prefix === '' ? '' : `${prefix}/`;
    const children = new Map<string, ResourceEntry['type']>();
    for (const key of this.files.keys()) {
      if (!key.startsWith(base)) continue;
      const rest = key.slice(base.length);
      const slash = rest.indexOf('/');
      children.set(slash < 0 ? rest : rest.slice(0, slash), slash < 0 ? 'file' : 'directory');
    }
    if (children.size === 0 && prefix !== '') throw missing(relativeDir);
    return [...children.entries()]
      .map(([name, type]) => ({ name, type }))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
  }
}

/** The folder `packages/core/resources/` in this repository, the root under vitest and from source. */
export function sourceResourcesRoot(): string {
  return path.resolve(import.meta.dirname, '..', '..', 'resources');
}

/** {@link Resources} over the real `packages/core/resources/` folder. */
export function sourceResources(): Resources {
  return new DirectoryResources(sourceResourcesRoot());
}
