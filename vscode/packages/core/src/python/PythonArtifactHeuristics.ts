import type { AcadusWorkspace } from '../contracts/workspace';
import { serviceKey } from '../contracts/workspace';
import { TreeSitterDetector } from './TreeSitterDetector';
import type { ArtifactCandidate, PythonArtifactDetector, SourcePosition } from './rules';

/**
 * Finds artifact-producing calls in Python source. Kotlin: `engine/PythonArtifactHeuristics.kt`, used by
 * Register Producer (whole file), Declare Artifact (the call at the caret) and the `acadus_detect_artifacts`
 * tool (whole file).
 *
 * The parser is created on first use from the files in `resources/python/` and kept until `dispose`.
 */
export interface PythonArtifactHeuristics {
  /** Every candidate of `source`, in document order. A source above the size limit has none. */
  candidatesInFile(source: string): Promise<ArtifactCandidate[]>;
  /** The candidate of the nearest call that encloses `position`, if it is one. */
  candidateAt(source: string, position: SourcePosition): Promise<ArtifactCandidate | null>;
}
export const PythonArtifactHeuristicsKey =
  serviceKey<PythonArtifactHeuristics>('acadus.pythonArtifacts');

/** A source larger than this (in UTF-16 units) is not scanned: the parse blocks the extension host. */
export const MAX_PYTHON_SOURCE_LENGTH = 2 * 1024 * 1024;

/** The service over a backend that is made on first use. Tests pass their own `createDetector`. */
export class PythonArtifactHeuristicsImpl implements PythonArtifactHeuristics {
  private detector: Promise<PythonArtifactDetector> | undefined;
  private disposed = false;

  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly createDetector: () => Promise<PythonArtifactDetector> = () =>
      TreeSitterDetector.create({
        runtimeWasm: workspace.platform.resources.path('python/web-tree-sitter.wasm'),
        grammarWasm: workspace.platform.resources.path('python/tree-sitter-python.wasm'),
      }),
  ) {}

  private backend(): Promise<PythonArtifactDetector> {
    if (this.disposed)
      return Promise.reject(new Error('The Python artifact detector was disposed.'));
    this.detector ??= this.createDetector().catch((error: unknown) => {
      // A failed start is tried again on the next call.
      this.detector = undefined;
      throw error;
    });
    return this.detector;
  }

  async candidatesInFile(source: string): Promise<ArtifactCandidate[]> {
    if (source.length > MAX_PYTHON_SOURCE_LENGTH) {
      this.workspace.platform.log.warn(
        `A Python file of ${source.length} characters is too large to scan for artifacts.`,
      );
      return [];
    }
    return (await this.backend()).detect(source);
  }

  async candidateAt(source: string, position: SourcePosition): Promise<ArtifactCandidate | null> {
    if (source.length > MAX_PYTHON_SOURCE_LENGTH) return null;
    return (await this.backend()).candidateAt(source, position);
  }

  dispose(): void {
    this.disposed = true;
    const pending = this.detector;
    this.detector = undefined;
    void pending?.then((detector) => detector.dispose()).catch(() => undefined);
  }
}
