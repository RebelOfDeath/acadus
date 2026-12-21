// The actions behind the Register Producer and Declare Artifact forms: what the plugin's
// `RegisterProducerAction` and `DeclareArtifactIntention` do around their dialogs (PRV-17, A1, A2).
import { ManifestUnreadableError, scriptLanguageOf } from '@acadus/core';
import type { ArtifactDecl, ManifestWriteService, Producer, Prompts } from '@acadus/core';
import type {
  ArtifactCandidateData,
  DeclareArtifactValues,
  RegisterProducerValues,
} from '@acadus/webview-ui/forms';

type Notifier = Pick<Prompts, 'notify'>;

function toDecl(artifact: {
  id: string;
  kind: 'figure' | 'value';
  path: string;
  selector: string | null;
  format: string | null;
}): ArtifactDecl {
  return {
    id: artifact.id,
    kind: artifact.kind,
    path: artifact.path,
    ...(artifact.selector !== null ? { selector: artifact.selector } : {}),
    ...(artifact.format !== null ? { format: artifact.format } : {}),
  };
}

/** The calls the scan of a script of this extension looks for, for the message when it finds none. */
function detectionHint(scriptPath: string): string {
  switch (scriptLanguageOf(scriptPath)) {
    case 'r':
      return 'Acadus looks for ggsave, png, pdf, write.csv, write_csv, write_json, writeLines, etc.';
    case 'julia':
      return 'Acadus looks for savefig, save, CSV.write, JSON3.write, open(..., "w"), etc.';
    case 'matlab':
      return 'Acadus looks for saveas, exportgraphics, print, writetable, writematrix, fopen(..., "w"), etc.';
    case 'stata':
      return 'Acadus looks for graph export, export delimited, outsheet, esttab, putexcel set, etc.';
    default:
      return 'Acadus looks for savefig, to_csv, json.dump, etc.';
  }
}

export type RegisterProducerResult =
  'no-candidates' | 'cancelled' | 'nothing-selected' | 'registered' | 'failed';

export interface RegisterProducerDeps {
  /** Script path relative to the folder, with `/`. */
  scriptPath: string;
  /** What the scan of the file found (C2: `PythonArtifactHeuristics` for Python, the line detector for the other languages). */
  candidates: readonly ArtifactCandidateData[];
  form(data: {
    scriptPath: string;
    candidates: ArtifactCandidateData[];
  }): Promise<RegisterProducerValues | undefined>;
  manifest: Pick<ManifestWriteService, 'registerProducer'>;
  prompts: Notifier;
}

/**
 * Register as Producer. With no candidates it says so and writes nothing. A form with no row checked also
 * writes nothing, as in the plugin. A manifest that cannot be written is reported, not thrown.
 */
export async function registerProducerFlow(
  deps: RegisterProducerDeps,
): Promise<RegisterProducerResult> {
  const { scriptPath, candidates, prompts } = deps;
  if (candidates.length === 0) {
    await prompts.notify({
      level: 'info',
      message: `No artifact-producing calls detected in ${scriptPath}.`,
      detail: detectionHint(scriptPath),
    });
    return 'no-candidates';
  }
  const values = await deps.form({ scriptPath, candidates: [...candidates] });
  if (!values) return 'cancelled';
  if (values.artifacts.length === 0) return 'nothing-selected';
  const producer: Producer = {
    id: values.producerId,
    script: scriptPath,
    interpreter: 'project',
    inputs: [],
    artifacts: values.artifacts.map(toDecl),
    args: [],
    env: {},
    tests: [],
  };
  try {
    const outcome = await deps.manifest.registerProducer(producer);
    void prompts.notify({
      level: 'info',
      message: `Producer '${outcome.producerId}' with ${values.artifacts.length} artifact(s) added to manifest.`,
      ...(outcome.problems.length > 0 ? { detail: outcome.problems.join('\n\n') } : {}),
    });
    return 'registered';
  } catch (error) {
    // Only an unreadable manifest is reported here, as in the plugin; anything else is a bug and propagates.
    if (!(error instanceof ManifestUnreadableError)) throw error;
    void prompts.notify({
      level: 'error',
      message: 'Producer not registered.',
      detail: error instanceof Error ? error.message : String(error),
    });
    return 'failed';
  }
}

/** The manuscript snippet that binds the artifact, copied to the clipboard after a declaration (A1). */
export function artifactAnchor(artifact: Pick<ArtifactDecl, 'id' | 'kind' | 'path'>): string {
  return artifact.kind === 'figure'
    ? `% acadus:figure id=${artifact.id}\n\\includegraphics{${artifact.path}}`
    : `\\acadusvalue{${artifact.id}}`;
}

export type DeclareArtifactResult = 'cancelled' | 'declared' | 'failed';

export interface DeclareArtifactDeps {
  scriptPath: string;
  candidate: ArtifactCandidateData;
  form(data: {
    scriptPath: string;
    candidate: ArtifactCandidateData;
  }): Promise<DeclareArtifactValues | undefined>;
  manifest: Pick<ManifestWriteService, 'declareArtifact'>;
  prompts: Notifier;
  copyToClipboard(text: string): unknown;
}

/** Declare as artifact: write the manifest entry, copy the anchor with the id that was written, and say so. */
export async function declareArtifactFlow(
  deps: DeclareArtifactDeps,
): Promise<DeclareArtifactResult> {
  const { scriptPath, candidate, prompts } = deps;
  const values = await deps.form({ scriptPath, candidate });
  if (!values) return 'cancelled';
  const artifact = toDecl(values.artifact);
  try {
    const outcome = await deps.manifest.declareArtifact({
      script: scriptPath,
      producerId: values.producerId === '' ? null : values.producerId,
      artifact,
      extraInputs: values.extraInputs,
    });
    // The id that was written: a collision gets a `_2` suffix.
    const anchor = artifactAnchor({ ...artifact, id: outcome.artifactId });
    await deps.copyToClipboard(anchor);
    const notes = outcome.problems.map((problem) => `${problem}\n\n`).join('');
    void prompts.notify({
      level: 'info',
      message: `Artifact '${outcome.artifactId}' declared in manifest.`,
      detail: `${notes}Anchor snippet copied to clipboard:\n${anchor}`,
    });
    return 'declared';
  } catch (error) {
    if (!(error instanceof ManifestUnreadableError)) throw error;
    void prompts.notify({
      level: 'error',
      message: 'Artifact not declared.',
      detail: error instanceof Error ? error.message : String(error),
    });
    return 'failed';
  }
}
