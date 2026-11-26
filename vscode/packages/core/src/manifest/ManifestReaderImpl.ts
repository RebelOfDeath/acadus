import type { ManifestReader, ManifestReading } from '../implementation/seams';
import { parseManifestYaml } from './ManifestParser';

/**
 * Parses the text of a `.acadus/manifest.yaml` for the implementation flow, which reads the project's manifest, the
 * manifest of a worktree and the one of the base commit. The real parser (Kotlin:
 * `ArtifactManifestParser.parseYamlContent`) behind the seam of `implementation/seams.ts`. Never throws: text that
 * is not YAML, or not a mapping, is one problem and no producers.
 */
export class ManifestReaderImpl implements ManifestReader {
  parse(text: string, path: string): ManifestReading {
    try {
      const result = parseManifestYaml(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text, path);
      return { producers: result.producers, problems: result.problems.map((p) => p.message) };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return { producers: [], problems: [`Failed to read manifest: ${reason}`] };
    }
  }
}
