import type { PromptRef } from '../model/agents';
import type { Resources } from '../contracts/resources';

/**
 * A prompt that ships with the extension, identified by `id` and `version`. Released versions never change, so a
 * job record naming `plan` version 1 says exactly what the model was told. Kotlin: `PromptTemplate`.
 */
export interface PromptTemplate {
  readonly id: string;
  readonly version: number;
  readonly text: string;
  readonly ref: PromptRef;
  /**
   * `text` with each `{{name}}` replaced by the value under that name. Values are inserted as they are and never
   * searched for further placeholders. A placeholder without a value throws, so a prompt cannot go out with a hole.
   */
  render(variables?: Readonly<Record<string, string>>): string;
}

const PLACEHOLDER = /\{\{([A-Za-z][A-Za-z0-9_]*)\}\}/g;

/** Build a template from its text. */
export function createPromptTemplate(id: string, version: number, text: string): PromptTemplate {
  return {
    id,
    version,
    text,
    ref: { id, version },
    render(variables = {}) {
      return text.replace(PLACEHOLDER, (_whole, name: string) => {
        const value = Object.hasOwn(variables, name) ? variables[name] : undefined;
        if (value === undefined) {
          throw new Error(`Prompt template ${id} v${version} needs a value for {{${name}}}`);
        }
        return value;
      });
    },
  };
}

function parseProperties(text: string): Map<string, string> {
  const props = new Map<string, string>();
  for (const raw of text.split(/\r\n|\n|\r/)) {
    const line = raw.trim();
    if (line.length === 0 || line.startsWith('#') || line.startsWith('!')) continue;
    const separator = line.search(/[=:]/);
    if (separator < 0) continue;
    props.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
  }
  return props;
}

/**
 * Loads the template `id` from `prompts/` in the bundled resources: at `version`, or at the version
 * `prompts/index.properties` names. Kotlin: `PromptTemplates.load`. Workstream C4 owns the agent layer's
 * own loader; this one reads the same files for the `plan` and `implement` templates.
 */
export async function loadPromptTemplate(
  resources: Resources,
  id: string,
  version?: number,
): Promise<PromptTemplate> {
  let resolved = version;
  if (resolved === undefined) {
    let index: Map<string, string>;
    try {
      index = parseProperties(await resources.readText('prompts/index.properties'));
    } catch {
      index = new Map();
    }
    const parsed = Number.parseInt(index.get(id) ?? '', 10);
    if (Number.isNaN(parsed)) throw new Error(`No prompt template named ${id}`);
    resolved = parsed;
  }
  let text: string;
  try {
    text = await resources.readText(`prompts/${id}/v${resolved}.txt`);
  } catch {
    throw new Error(`Prompt template ${id} has no version ${resolved}`);
  }
  return createPromptTemplate(id, resolved, text);
}
