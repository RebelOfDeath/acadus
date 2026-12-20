import type { Operation } from '../contracts/progress';
import { serviceKey } from '../contracts/workspace';
import type { ProducerRunner } from '../contracts/services';
import type { JsonObject } from '../model/json';
import type { Producer } from '../model/provenance';

/**
 * What the implementation flow needs from workstreams that are not its own. Each interface is small on
 * purpose: the owner of the real code registers an adapter under the key, and the implementation code and its
 * tests never import the owner's module.
 */

/** What an `acadus-kb` command printed, reduced to what the flow reads. Kotlin: `AcadusKbCli.Result`. */
export interface KbCliResult {
  /** Exit code 0, no time-out, and the final JSON line does not say `status: failure`. */
  readonly ok: boolean;
  /** The final JSON object the command printed, when there was one. */
  readonly json: JsonObject | undefined;
  /** What to tell the person when `ok` is false: the JSON's `error`, else its `reason`, else the last line of stderr. */
  readonly failureMessage: string;
}

/**
 * The project's knowledge base as the implementation flow uses it: reading an idea, filing proposals, and
 * the facts needed to hand acadus-kb to an agent. Implemented by workstream C6 over its knowledge base
 * service (Kotlin: `KnowledgeBaseService`), registered under {@link ImplementationKbKey}.
 */
export interface ImplementationKb {
  /**
   * Why ideas cannot be read for this project's connection, or `undefined` when they can (a local folder or
   * a command connection with an acadus-kb that has `ideation`). Kotlin: `ideationProblem`.
   */
  ideationProblem(): Promise<string | undefined>;
  /**
   * Runs `acadus-kb <args>` against this project's knowledge base (the connection's prefix, the executable
   * and the timeout are the implementer's) and returns the result. Never rejects for a command that fails.
   * Kotlin: `KnowledgeBaseService.run`.
   */
  run(args: readonly string[], operation: Operation): Promise<KbCliResult>;
  /** The knowledge base folder when the connection is a folder that holds `acadus-kb.toml`, else `undefined`. Kotlin: `isPresent` and `root`. */
  folder(): Promise<string | undefined>;
  /** The resolved `acadus-kb` program (a path), or `undefined` when none resolves. Kotlin: `AcadusKbCli.resolveExecutable`. */
  executable(): Promise<string | undefined>;
  /** Whether the installed acadus-kb has `serve mcp --read-only`, read from `serve --help` once per executable. Kotlin: `mcpReadOnlySupported`. */
  mcpReadOnlySupported(): Promise<boolean>;
}
export const ImplementationKbKey = serviceKey<ImplementationKb>('acadus.implementation.kb');

/** The result of reading a manifest. Kotlin: `ManifestParseResult`, with the problem messages only. */
export interface ManifestReading {
  producers: Producer[];
  problems: string[];
}

/**
 * Parses the text of a `.acadus/manifest.yaml`. Workstream C2 owns the parser and registers it with `registerManifestServices`; it is the real parser (Kotlin:
 * `ArtifactManifestParser.parseYamlContent`); the implementation flow uses it on the project's manifest
 * and on the manifest of a worktree and of the base commit. Never throws.
 */
export interface ManifestReader {
  parse(text: string, path: string): ManifestReading;
}
export const ManifestReaderKey = serviceKey<ManifestReader>('acadus.implementation.manifestReader');

/** The run requests of the smoke check. */
export interface SmokeBackends {
  /** `acadus-exp` or `built-in`, as the settings choose. Kotlin: `ExecutionService.runnerKind`. */
  runnerKind(): 'acadus-exp' | 'built-in';
  /**
   * A runner for acadus-exp rooted at `root` (a worktree), or `undefined` when none can be made. Kotlin:
   * `AcadusExpRunner(project, root)`. Workstream C5 provides it; the result carries the missing-program text
   * when acadus-exp is not installed.
   */
  acadusExpRunner(root: string): ProducerRunner | undefined;
  /** The interpreter the project is configured to use for `producer` with the built-in runner, if any. Kotlin: `ExecutionService.configuredInterpreter`. */
  projectInterpreter(producer: Producer): Promise<string | undefined>;
}
export const SmokeBackendsKey = serviceKey<SmokeBackends>('acadus.implementation.smokeBackends');
