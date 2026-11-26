import type { FileSystem } from '../contracts';

/**
 * Add `entry` to the `.gitignore` at `gitignorePath` unless the text already contains it anywhere (so a
 * commented-out line counts as present). A missing or blank file gets only the entry; otherwise the entry
 * follows the existing text after a newline (a blank line when the text already ends with one). Kotlin:
 * `ensureShadowIgnored` of `OverleafSyncAdapter` and `TemplateMigrationService`.
 */
export async function ensureGitignoreEntry(
  fs: FileSystem,
  gitignorePath: string,
  entry: string,
): Promise<void> {
  let existing: string;
  try {
    existing = await fs.readText(gitignorePath);
  } catch {
    existing = '';
  }
  if (existing.includes(entry)) return;
  await fs.writeFile(
    gitignorePath,
    existing.trim() === '' ? `${entry}\n` : `${existing}\n${entry}\n`,
  );
}
