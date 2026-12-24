import type { AcadusWorkspace } from '../contracts/workspace';
import { ensureGitignoreEntry } from '../scaffold/gitignore';
import type { StoredFinding } from './textCheck';

/** The file, relative to the project. A cache of this machine, ignored by git. */
export const TEXT_CHECK_PATH = '.acadus/text-check.json';
export const TEXT_CHECK_SCHEMA = 'acadus-text-check/1';

/** What Check text read and found, until a person decides. */
export interface TextCheckState {
  /** Paragraph key to what its reading found. An empty list says that the paragraph was read and needs nothing. */
  readonly read: Readonly<Record<string, readonly StoredFinding[]>>;
  /** Findings a person turned down. They are not proposed for the same sentence again. */
  readonly dismissed: readonly StoredFinding[];
}

const EMPTY: TextCheckState = { read: {}, dismissed: [] };

function findingsIn(value: unknown): StoredFinding[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const findings: StoredFinding[] = [];
  for (const entry of value as unknown[]) {
    if (typeof entry !== 'object' || entry === null) return undefined;
    const { sentence, rule, claim } = entry as Record<string, unknown>;
    if (typeof sentence !== 'string' || typeof rule !== 'string' || typeof claim !== 'string') {
      return undefined;
    }
    findings.push({ sentence, rule, claim });
  }
  return findings;
}

/** The state in the file's text. A file that cannot be read is an empty cache: its paragraphs are read again. */
export function parseTextCheck(text: string): TextCheckState {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return EMPTY;
  }
  if (typeof value !== 'object' || value === null) return EMPTY;
  const { schema, read, dismissed } = value as Record<string, unknown>;
  if (schema !== TEXT_CHECK_SCHEMA || typeof read !== 'object' || read === null) return EMPTY;
  const entries: [string, StoredFinding[]][] = [];
  for (const [key, list] of Object.entries(read)) {
    const findings = findingsIn(list);
    if (findings !== undefined) entries.push([key, findings]);
  }
  return { read: Object.fromEntries(entries), dismissed: findingsIn(dismissed) ?? [] };
}

/** Reads and writes the cache of Check text. Kotlin: `engine/rules/TextCheckStore.kt`. */
export class TextCheckStore {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get file(): string {
    return this.workspace.resolve(TEXT_CHECK_PATH);
  }

  async read(): Promise<TextCheckState> {
    return parseTextCheck(await this.workspace.platform.fs.readText(this.file).catch(() => ''));
  }

  async write(state: TextCheckState): Promise<void> {
    const { fs } = this.workspace.platform;
    if ((await fs.stat(this.file).catch(() => undefined)) === undefined) {
      // A project from before this file existed has no entry for it.
      await ensureGitignoreEntry(fs, this.workspace.resolve('.gitignore'), TEXT_CHECK_PATH);
    }
    const text = JSON.stringify({ schema: TEXT_CHECK_SCHEMA, ...state }, null, 2);
    await fs.writeFileAtomic(this.file, `${text}\n`);
  }
}
