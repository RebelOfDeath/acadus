import {
  type AcadusWorkspace,
  FingerprintServiceKey,
  ProvenanceGraphServiceKey,
  serviceKey,
} from '../contracts';
import type { GroundingProblem } from '../model/problems';

/**
 * Checks that what the manuscript shows matches what the artifacts hold. Kotlin: `ClaimGroundingService`.
 * The citation check (`checkCitations`, which delegates to ARS) belongs to the references workstream.
 */
export class ClaimGroundingService {
  constructor(private readonly workspace: AcadusWorkspace) {}

  /**
   * One problem for every binding of a value artifact whose rendered text (from the generated values file)
   * differs from the artifact's current formatted value. A binding without a rendered text is skipped, and
   * so is an artifact whose current value cannot be extracted.
   */
  async verifyValues(): Promise<GroundingProblem[]> {
    const graph = this.workspace.get(ProvenanceGraphServiceKey);
    const fingerprints = this.workspace.get(FingerprintServiceKey);
    const problems: GroundingProblem[] = [];

    for (const producer of graph.graph().producers) {
      for (const artifact of producer.artifacts) {
        if (artifact.kind !== 'value') continue;
        const expected = await fingerprints.extractFormattedValue(artifact);
        if (expected === undefined) continue;
        for (const binding of graph.bindingsForArtifact(artifact.id)) {
          const actual = binding.renderedText;
          if (actual === null || actual === undefined) continue;
          if (actual !== expected) problems.push({ binding, expected, actual });
        }
      }
    }
    return problems;
  }
}

export const ClaimGroundingServiceKey = serviceKey<ClaimGroundingService>('acadus.claimGrounding');
