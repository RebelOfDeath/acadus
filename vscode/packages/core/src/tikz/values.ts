/** The generated numbers of the paper (`\\acadusvalue{id}`) in pictures. */
import path from 'node:path';
import { type AcadusWorkspace, PropagationServiceKey } from '../contracts';
import { parseGeneratedValuesContent } from '../latex/generatedValues';

const VALUE_MACRO = /\\acadusvalue\s*\{([A-Za-z0-9_]+)\}/g;

/** The ids that `text` asks for, each once, sorted. */
export function referencedValues(text: string): string[] {
  return [...new Set([...text.matchAll(VALUE_MACRO)].map((match) => match[1] as string))].sort();
}

/** `text` with each known value written in place of its macro. */
export function substituteValues(text: string, values: ReadonlyMap<string, string>): string {
  return text.replace(VALUE_MACRO, (written, id: string) => {
    const value = values.get(id);
    return value === undefined ? written : `{${value}}`;
  });
}

/** The generated values file of the project, else the one beside the root document. */
export async function readValues(
  workspace: AcadusWorkspace,
  rootDir: string,
): Promise<{ values: Map<string, string>; content: string }> {
  try {
    await workspace.tryGet(PropagationServiceKey)?.ensureValuesFileWritten();
  } catch {
    // The values then show as unknown.
  }
  const setting = workspace.platform.settings.get('acadus.latex.generatedValuesPath');
  for (const file of [workspace.resolve(setting), path.join(rootDir, 'acadus-values.tex')]) {
    const content = await workspace.platform.fs.readText(file).catch(() => undefined);
    if (content !== undefined) return { values: parseGeneratedValuesContent(content), content };
  }
  return { values: new Map(), content: '' };
}

/**
 * `\\acadusvalue` for the diagram engine, which reads no packages and no `\\csname`: one comparison per id that
 * the picture uses. An id without a value shows as `??`, as in a compile. The document keeps the macro.
 */
export function valueDefinitions(
  ids: readonly string[],
  values: ReadonlyMap<string, string>,
): string {
  let chain = '{??}';
  for (const id of [...ids].reverse()) {
    const value = values.get(id);
    if (value !== undefined) chain = `{\\ifthenelse{\\equal{#1}{${id}}}{${value}}${chain}}`;
  }
  return `\\newcommand{\\acadusvalue}[1]${chain}`;
}
