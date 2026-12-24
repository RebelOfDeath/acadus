import { ToolError } from '../contracts/errors';
import type { AcadusWorkspace } from '../contracts/workspace';
import type { AcceptedRule } from './checkRules';

/** The file, relative to the project. It is committed, so that co-authors share what was accepted. */
export const RULES_PATH = '.acadus/rules.json';
export const RULES_SCHEMA = 'acadus-rules/1';

function compare(a: AcceptedRule, b: AcceptedRule): number {
  if (a.rule !== b.rule) return a.rule < b.rule ? -1 : 1;
  return a.sentence < b.sentence ? -1 : a.sentence > b.sentence ? 1 : 0;
}

/** The text of the file: sorted, one entry per line, so that git merges it line by line. */
export function formatRules(accepted: readonly AcceptedRule[]): string {
  const lines = [...accepted]
    .sort(compare)
    .map(({ rule, sentence }) => `    ${JSON.stringify({ rule, sentence })}`);
  const list = lines.length === 0 ? '[]' : `[\n${lines.join(',\n')}\n  ]`;
  return `{\n  "schema": "${RULES_SCHEMA}",\n  "accepted": ${list}\n}\n`;
}

/** The entries of the file's text, or `undefined` when it cannot be read or has another schema. */
export function parseRules(text: string): AcceptedRule[] | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const { schema, accepted } = value as { schema?: unknown; accepted?: unknown };
  if (schema !== RULES_SCHEMA || !Array.isArray(accepted)) return undefined;
  const entries: AcceptedRule[] = [];
  for (const entry of accepted as unknown[]) {
    if (typeof entry !== 'object' || entry === null) return undefined;
    const { rule, sentence } = entry as { rule?: unknown; sentence?: unknown };
    if (typeof rule !== 'string' || typeof sentence !== 'string') return undefined;
    entries.push({ rule, sentence });
  }
  return entries;
}

export const UNREADABLE_RULES = `${RULES_PATH} cannot be read, so no rule counts as accepted. Fix the file or delete it.`;

/** Reads and writes the accepted rules. Kotlin: `engine/rules/RuleStore.kt`. */
export class RuleStore {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get file(): string {
    return this.workspace.resolve(RULES_PATH);
  }

  /** The accepted rules. An unreadable file counts as none, with `problem` set. */
  async read(): Promise<{ accepted: AcceptedRule[]; problem: string | undefined }> {
    const { fs } = this.workspace.platform;
    if ((await fs.stat(this.file).catch(() => undefined)) === undefined) {
      return { accepted: [], problem: undefined };
    }
    const accepted = parseRules(await fs.readText(this.file).catch(() => ''));
    return accepted === undefined
      ? { accepted: [], problem: UNREADABLE_RULES }
      : { accepted, problem: undefined };
  }

  /**
   * Accept `added`. An older entry of the same rule is dropped when no sentence of the manuscript has its
   * fingerprint any more (`inUse`). Refuses to replace a file that cannot be read.
   */
  async accept(added: readonly AcceptedRule[], inUse: readonly AcceptedRule[]): Promise<void> {
    if (added.length === 0) return;
    const { accepted, problem } = await this.read();
    if (problem !== undefined) throw new ToolError(problem);
    const key = (entry: AcceptedRule): string => `${entry.rule}\n${entry.sentence}`;
    const used = new Set(inUse.map(key));
    const touched = new Set(added.map((entry) => entry.rule));
    const next = new Map<string, AcceptedRule>();
    for (const entry of accepted) {
      if (!touched.has(entry.rule) || used.has(key(entry))) next.set(key(entry), entry);
    }
    for (const entry of added) next.set(key(entry), entry);
    await this.workspace.platform.fs.writeFileAtomic(this.file, formatRules([...next.values()]));
  }
}
