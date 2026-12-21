import path from 'node:path';
import { ManifestWriteServiceKey, ProvenanceGraphServiceKey } from '../contracts/services';
import type { ManifestWriteOutcome } from '../contracts/services';
import type { AcadusWorkspace } from '../contracts/workspace';
import { detectScriptArtifacts } from '../languages/LineArtifactDetector';
import { producerIdOfScript, scriptLanguageOf } from '../languages/scriptLanguages';
import { PythonArtifactHeuristicsKey } from '../python/PythonArtifactHeuristics';
import type { ArtifactDecl, ArtifactKind, Producer } from '../model/provenance';
import { bindingSnippet } from '../staleness/messages';
import {
  parseArtifactKind,
  rebuildGraph,
  relativize,
  requireAcadusProject,
  resolveInProject,
  toolError,
} from './support';

/** The artifact argument of `acadus_register_producer`. Kotlin: `ArtifactSpec`. */
export interface ArtifactSpec {
  id: string;
  kind: string;
  path: string;
  selector?: string | null;
  format?: string | null;
}

/** Kotlin: `DetectedArtifact`. */
export interface DetectedArtifact {
  suggestedId: string;
  kind: string;
  path: string;
  line: number | null;
}

/** Kotlin: `DetectedArtifacts`. */
export interface DetectedArtifacts {
  script: string;
  artifacts: DetectedArtifact[];
}

/** Kotlin: `ManifestWriteReport`. */
export interface ManifestWriteReport {
  producerId: string;
  createdProducer: boolean;
  addedArtifactIds: string[];
  bindingSnippets: Record<string, string>;
  problems: string[];
}

const ARTIFACT_ID = /^[A-Za-z0-9_]+$/;

function nonBlank(value: string | null | undefined): string | null {
  return value === null || value === undefined || value.trim() === '' ? null : value;
}

/** The part of a project-relative path after the last `/`, without the extension of a script language (`.py`, `.R`, `.jl`, `.m`, `.do`). */
const defaultProducerId = producerIdOfScript;

/**
 * Writes to `.acadus/manifest.yaml` the way Declare Artifact and Register Producer do. Kotlin: `ManifestOps`
 * of `mcp/ManifestToolset.kt` (parity item AGT-41).
 */
export class ManifestOps {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get graphService() {
    return this.workspace.get(ProvenanceGraphServiceKey);
  }

  async detectArtifacts(script: string): Promise<DetectedArtifacts> {
    const { fs, documents } = this.workspace.platform;
    const file = await resolveInProject(this.workspace, script);
    if ((await fs.stat(file).catch(() => undefined))?.type !== 'file') {
      toolError(`Script '${script}' does not exist.`);
    }
    const isPython = path.extname(file) === '.py';
    const language = isPython ? null : scriptLanguageOf(file);
    if (!isPython && language === null) {
      toolError(
        `Output detection understands Python (.py), R (.R, .r), Julia (.jl), MATLAB and Octave (.m) and Stata (.do) scripts; '${script}' is none of those.`,
      );
    }
    let source: string;
    try {
      source = await documents.readText(file);
    } catch {
      return toolError(`Script '${script}' is not a text file.`);
    }
    const candidates =
      language === null
        ? await this.workspace.get(PythonArtifactHeuristicsKey).candidatesInFile(source)
        : detectScriptArtifacts(language, source);
    const seen = new Set<string>();
    const artifacts: DetectedArtifact[] = [];
    for (const candidate of candidates) {
      if (seen.has(candidate.path)) continue;
      seen.add(candidate.path);
      artifacts.push({
        suggestedId: candidate.suggestedId,
        kind: candidate.kind,
        path: candidate.path,
        line: candidate.line,
      });
    }
    return { script: await relativize(this.workspace, file), artifacts };
  }

  async declareArtifact(
    script: string,
    artifact: ArtifactSpec,
    producerId: string | null,
    extraInputs: readonly string[],
  ): Promise<ManifestWriteReport> {
    await requireAcadusProject(this.workspace);
    const scriptPath = await this.existingScript(script);
    const declared = toDecl(artifact);
    const before = this.artifactIdsOf(producerId ?? defaultProducerId(scriptPath));
    const outcome = await this.workspace.get(ManifestWriteServiceKey).declareArtifact({
      script: scriptPath,
      producerId,
      artifact: declared,
      extraInputs,
    });
    return await this.report(outcome, before);
  }

  async registerProducer(
    script: string,
    producerId: string | null,
    artifacts: readonly ArtifactSpec[] | null,
    inputs: readonly string[],
    interpreter: string | null,
  ): Promise<ManifestWriteReport> {
    await requireAcadusProject(this.workspace);
    const scriptPath = await this.existingScript(script);
    const decls: ArtifactDecl[] = artifacts
      ? artifacts.map(toDecl)
      : (await this.detectArtifacts(scriptPath)).artifacts.map((detected) => ({
          id: detected.suggestedId,
          kind: parseArtifactKind(detected.kind),
          path: detected.path,
        }));
    if (decls.length === 0) {
      toolError(
        `No outputs were detected in '${scriptPath}'. Pass the artifacts explicitly (id, kind, path, and a selector for values).`,
      );
    }
    const id = nonBlank(producerId) ?? defaultProducerId(scriptPath);
    const before = this.artifactIdsOf(id);
    const producer: Producer = {
      id,
      script: scriptPath,
      interpreter: nonBlank(interpreter) ?? 'project',
      inputs: [...inputs],
      artifacts: decls,
      args: [],
      env: {},
      tests: [],
    };
    const outcome = await this.workspace.get(ManifestWriteServiceKey).registerProducer(producer);
    return await this.report(outcome, before);
  }

  private async report(
    outcome: ManifestWriteOutcome,
    before: ReadonlySet<string>,
  ): Promise<ManifestWriteReport> {
    // The service only schedules a rebuild; the agent's next call should see the write.
    await rebuildGraph(this.workspace);
    const added = (
      this.graphService.graph().producers.find((p) => p.id === outcome.producerId)?.artifacts ?? []
    ).filter((a) => !before.has(a.id));
    const bindingSnippets: Record<string, string> = {};
    for (const artifact of added) bindingSnippets[artifact.id] = bindingSnippet(artifact);
    return {
      producerId: outcome.producerId,
      createdProducer: outcome.created,
      addedArtifactIds: added.map((a) => a.id),
      bindingSnippets,
      problems: [...outcome.problems, ...this.graphService.problems().map((p) => p.message)],
    };
  }

  private artifactIdsOf(producerId: string): Set<string> {
    const producer = this.graphService.graph().producers.find((p) => p.id === producerId);
    return new Set((producer?.artifacts ?? []).map((a) => a.id));
  }

  private async existingScript(script: string): Promise<string> {
    const file = await resolveInProject(this.workspace, script);
    if ((await this.workspace.platform.fs.stat(file).catch(() => undefined))?.type !== 'file') {
      toolError(`Script '${script}' does not exist.`);
    }
    return await relativize(this.workspace, file);
  }
}

function toDecl(spec: ArtifactSpec): ArtifactDecl {
  if (!ARTIFACT_ID.test(spec.id)) {
    toolError(
      `Artifact id '${spec.id}' may only contain letters, digits and underscores (the manuscript macros only match those).`,
    );
  }
  const kind: ArtifactKind = parseArtifactKind(spec.kind);
  return {
    id: spec.id,
    kind,
    path: spec.path,
    selector: nonBlank(spec.selector),
    format: nonBlank(spec.format),
  };
}
