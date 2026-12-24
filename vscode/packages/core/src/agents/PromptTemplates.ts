import type { Resources } from '../contracts';
import type { PromptRef } from '../model/agents';

const PLACEHOLDER = /\{\{([A-Za-z][A-Za-z0-9_]*)}}/g;

/**
 * A prompt that ships with the extension, identified by `id` and `version`. Released versions never
 * change, so a job record naming `rewrite.system` version 1 says exactly what the model was told.
 * Kotlin: `PromptTemplate`.
 */
export class PromptTemplate {
  constructor(
    readonly id: string,
    readonly version: number,
    readonly text: string,
  ) {}

  get ref(): PromptRef {
    return { id: this.id, version: this.version };
  }

  /**
   * `text` with each `{{name}}` replaced by the value under that name. Values are inserted as they are
   * and never searched for further placeholders. A placeholder without a value is an error, so a prompt
   * cannot go out with a hole in it.
   */
  render(variables: Readonly<Record<string, string>> = {}): string {
    return this.text.replace(PLACEHOLDER, (_whole, name: string) => {
      const value = Object.hasOwn(variables, name) ? variables[name] : undefined;
      if (value === undefined) {
        throw new Error(
          `Prompt template ${this.id} v${this.version} needs a value for {{${name}}}`,
        );
      }
      return value;
    });
  }
}

/** Java `Properties` text as a map: `key=value` lines, `#` and `!` comments, whitespace trimmed. */
function parseProperties(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#') || line.startsWith('!')) continue;
    const match = /^([^=:\s]+)\s*[=:\s]\s*(.*)$/.exec(line);
    if (match) map.set(match[1] as string, (match[2] as string).trim());
    else map.set(line, '');
  }
  return map;
}

export const REWRITE_SYSTEM = 'rewrite.system';
export const TEMPLATE_MIGRATION_RECONCILE = 'template-migration.reconcile';
export const PLAN_TEMPLATE = 'plan';
export const IMPLEMENT_TEMPLATE = 'implement';
export const TEXT_CHECK_SYSTEM = 'text-check.system';
export const TEXT_WORDING_SYSTEM = 'text-wording.system';

/** Loads {@link PromptTemplate}s from `prompts/` in the bundled resources. Kotlin: `PromptTemplates`. */
export class PromptTemplates {
  private index: Promise<Map<string, string>> | null = null;

  constructor(private readonly resources: Resources) {}

  private current(): Promise<Map<string, string>> {
    this.index ??= this.resources
      .readText('prompts/index.properties')
      .then(parseProperties)
      .catch(() => new Map<string, string>());
    return this.index;
  }

  /** The ids that have a current version. */
  async ids(): Promise<Set<string>> {
    return new Set((await this.current()).keys());
  }

  /** The template `id` at `version`, or at its current version when `version` is omitted. */
  async load(id: string, version?: number | null): Promise<PromptTemplate> {
    let resolved = version ?? undefined;
    if (resolved === undefined) {
      const named = Number.parseInt((await this.current()).get(id) ?? '', 10);
      if (!Number.isInteger(named)) throw new Error(`No prompt template named ${id}`);
      resolved = named;
    }
    let text: string;
    try {
      text = await this.resources.readText(`prompts/${id}/v${resolved}.txt`);
    } catch {
      throw new Error(`Prompt template ${id} has no version ${resolved}`);
    }
    return new PromptTemplate(id, resolved, text);
  }
}
