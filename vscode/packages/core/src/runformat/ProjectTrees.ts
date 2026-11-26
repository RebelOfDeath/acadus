import type { ProjectTree } from '../contracts/fs';

/**
 * `tree` with its walk made once and kept, for one staleness pass (see `FingerprintService.inPass`). Hashes and lookups go
 * to `tree` unchanged. Kotlin: `WalkOnce`.
 */
export class WalkOnce implements ProjectTree {
  private walked: Promise<string[]> | undefined;

  constructor(private readonly tree: ProjectTree) {}

  fileHash(rel: string): Promise<string | null> {
    return this.tree.fileHash(rel);
  }

  exists(rel: string): Promise<boolean> {
    return this.tree.exists(rel);
  }

  async *walk(): AsyncGenerator<string> {
    this.walked ??= (async () => {
      const all: string[] = [];
      for await (const rel of this.tree.walk()) all.push(rel);
      return all;
    })();
    for (const rel of await this.walked) yield rel;
  }
}
