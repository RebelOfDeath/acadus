import type { AcadusWorkspace, ProvenanceGraph } from '@acadus/core';

/** The manifest, where problems with no file of their own are opened. */
export const MANIFEST_FILE = '.acadus/manifest.yaml';

/** A place to open: a project-relative file (with `/`) and, for a manuscript binding, an offset. */
export interface OpenTarget {
  readonly path: string;
  /** Offset in the text with `\n` line ends, as the bindings record it. */
  readonly offset?: number;
}

/**
 * Where an artifact opens: its first manuscript binding whose file exists, else its output file, else its
 * producer's script. Kotlin: `navigateToArtifact`. `undefined` when none of them exists.
 */
export async function artifactTarget(
  workspace: Pick<AcadusWorkspace, 'resolve' | 'platform'>,
  graph: ProvenanceGraph,
  artifactId: string,
): Promise<OpenTarget | undefined> {
  const exists = async (rel: string): Promise<boolean> =>
    (await workspace.platform.fs.stat(workspace.resolve(rel)))?.type === 'file';
  for (const binding of graph.bindings) {
    if (binding.artifactId === artifactId && (await exists(binding.manuscriptPath))) {
      return { path: binding.manuscriptPath, offset: binding.startOffset };
    }
  }
  for (const producer of graph.producers) {
    const artifact = producer.artifacts.find((a) => a.id === artifactId);
    if (!artifact) continue;
    if (await exists(artifact.path)) return { path: artifact.path };
    if (producer.script.length > 0 && (await exists(producer.script)))
      return { path: producer.script };
  }
  return undefined;
}

/**
 * The line and column of `offset` in `text`, where the offset counts the text with every `\r\n` and lone `\r`
 * read as one `\n` (decision L10: offsets that core takes from normalised documents are converted for files with
 * CRLF line ends). An offset past the end gives the end.
 */
export function positionFromOffset(
  text: string,
  offset: number,
): { line: number; character: number } {
  let line = 0;
  let lineStart = 0; // index in `text` of the first character of the current line
  let counted = 0; // characters of normalised text consumed so far
  let index = 0;
  while (index < text.length && counted < offset) {
    const char = text[index];
    if (char === '\r') {
      const width = text[index + 1] === '\n' ? 2 : 1;
      index += width;
      counted += 1;
      line++;
      lineStart = index;
    } else if (char === '\n') {
      index += 1;
      counted += 1;
      line++;
      lineStart = index;
    } else {
      index += 1;
      counted += 1;
    }
  }
  return { line, character: index - lineStart };
}
