import type { ArtifactCandidate, ArtifactDecl, Prompts } from '@acadus/core';

/** What the questions of Declare Artifact produced. */
export interface DeclareAnswers {
  readonly producerId: string;
  readonly artifact: ArtifactDecl;
  readonly extraInputs: readonly string[];
}

const ID_PATTERN = /^[A-Za-z0-9_]+$/;

/** The producer id the dialog suggests: the script's file name without `.py`. */
export function producerIdOf(script: string): string {
  const name = script.slice(script.lastIndexOf('/') + 1);
  return name.endsWith('.py') ? name.slice(0, -3) : name;
}

/**
 * The dialog "Acadus: Declare Artifact" of the plugin, one question at a time (PRV-18): producer id, artifact
 * id, kind, output path, then selector and format for a value, and extra inputs. Every field starts with the
 * plugin's default. Escape in any step cancels the whole declaration and nothing is written. The artifact id
 * and the producer id must be what the manifest schema accepts (letters, digits and underscores); the plugin
 * lets anything through and writes a manifest that its own schema then flags.
 */
export async function declareArtifactSteps(
  prompts: Prompts,
  candidate: Pick<ArtifactCandidate, 'kind' | 'path' | 'suggestedId'>,
  script: string,
): Promise<DeclareAnswers | undefined> {
  const producerId = await prompts.input({
    title: 'Acadus: Declare Artifact: Producer id',
    prompt: 'The producer that runs this script. Leave blank to use the script name.',
    value: producerIdOf(script),
    validate: (text) =>
      text.trim() === '' || ID_PATTERN.test(text.trim())
        ? undefined
        : 'Use letters, digits and underscores.',
  });
  if (producerId === undefined) return undefined;
  const artifactId = await prompts.input({
    title: 'Acadus: Declare Artifact: Artifact id',
    prompt: 'The id the manuscript uses in \\acadusvalue{...} or % acadus:figure id=...',
    value: candidate.suggestedId,
    validate: (text) =>
      ID_PATTERN.test(text.trim()) ? undefined : 'Use letters, digits and underscores.',
  });
  if (artifactId === undefined) return undefined;
  const kind = await prompts.pick(
    [
      { value: 'figure' as const, label: 'figure', picked: candidate.kind === 'figure' },
      { value: 'value' as const, label: 'value', picked: candidate.kind === 'value' },
    ],
    { title: 'Acadus: Declare Artifact: Kind' },
  );
  if (kind === undefined) return undefined;
  const path = await prompts.input({
    title: 'Acadus: Declare Artifact: Output path',
    prompt: 'The file the script writes, relative to the project.',
    value: candidate.path,
    validate: (text) => (text.trim() === '' ? 'An output path is needed.' : undefined),
  });
  if (path === undefined) return undefined;
  let selector = '';
  let format = '';
  if (kind === 'value') {
    const answeredSelector = await prompts.input({
      title: 'Acadus: Declare Artifact: Selector',
      prompt: 'JSON path, e.g. $.accuracy.',
      placeholder: '$.accuracy',
    });
    if (answeredSelector === undefined) return undefined;
    selector = answeredSelector;
    const answeredFormat = await prompts.input({
      title: 'Acadus: Declare Artifact: Format',
      prompt: 'Python format spec, e.g. .2%. Leave blank for the value as it is.',
      placeholder: '.2%',
    });
    if (answeredFormat === undefined) return undefined;
    format = answeredFormat;
  }
  const extra = await prompts.input({
    title: 'Acadus: Declare Artifact: Extra inputs',
    prompt: 'Comma-separated project-relative paths beyond the script itself. Optional.',
  });
  if (extra === undefined) return undefined;
  return {
    producerId,
    artifact: {
      id: artifactId.trim(),
      kind,
      path: path.trim(),
      selector: selector.trim() === '' ? null : selector.trim(),
      format: format.trim() === '' ? null : format.trim(),
    },
    extraInputs: extra
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== ''),
  };
}
