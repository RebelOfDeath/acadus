import path from 'node:path';
import type { AcadusWorkspace, DirEntry } from '../contracts';
import { shouldEnterDirectory } from '../latex/TexFiles';

/**
 * Every `.bib` file of the project, in the walk order of the `.tex` files. A folder that is not set up for
 * Acadus names no bibliography, so this is how its references are found. Kotlin: `projectBibFiles`.
 */
export async function projectBibFiles(workspace: AcadusWorkspace): Promise<string[]> {
  const { fs } = workspace.platform;
  const found: string[] = [];
  const visit = async (dir: string, isRoot: boolean): Promise<void> => {
    const entries: DirEntry[] = await fs.readDir(dir).catch(() => []);
    const names = entries.map((entry) => entry.name);
    if (!isRoot && !shouldEnterDirectory(path.basename(dir), names)) return;
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const absolute = path.join(dir, entry.name);
      if (entry.type === 'directory') await visit(absolute, false);
      else if (entry.type === 'file' && /\.bib$/i.test(entry.name)) found.push(absolute);
    }
  };
  await visit(workspace.root, true);
  return found;
}
