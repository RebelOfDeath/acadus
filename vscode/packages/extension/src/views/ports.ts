import type {
  ConfigurationSummary,
  ExperimentComparison,
  ExperimentEntry,
  ExperimentStatus,
  ZoteroCollection,
  ZoteroItem,
  ZoteroLibrary,
  TrackedReference,
  BibConflict,
  BibSyncOutcome,
  ExpTargetCheck,
  ExpTargetList,
} from '@acadus/core';

/**
 * What the views need from core areas that are not on `main` yet, as small interfaces. Each has a fake in the
 * tests and a default here that says "not available", so a view shows a plain state instead of failing. When
 * the core area lands, an adapter over its exports replaces the default (the comment on each port names the
 * export it wants). Graph and staleness are not here: they come from the ports in `contracts/services.ts`.
 */

/** Facts for the Overview that take file reads to find out. Each may be unknown. */
export interface KnowledgeBaseFacts {
  readonly present: boolean;
  readonly name?: string;
  readonly papers: number;
  readonly openProposals: number;
}

/** C3 `LaTeXPdfSyncService.isPdfCurrent` and C6 `KnowledgeBaseService.status`. */
export interface FactsPort {
  /** Whether the PDF matches the propagated values, or `undefined` when it cannot be told. */
  pdfCurrent(): Promise<boolean | undefined>;
  knowledgeBase(): Promise<KnowledgeBaseFacts | undefined>;
  /** C7 `PaperTemplate.fromId(id).displayName`: the name of a venue template for the Overview. */
  templateName(id: string): string;
}

/** A run as the Runs view shows it. Built from a record by `RunEntry` helpers. */
export interface RunEntry {
  readonly runId: string;
  readonly producerId: string;
  readonly script: string | null;
  readonly timestamp: string | null;
  readonly state: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly runner: string;
  readonly target: string | null;
  readonly detail: string | null;
  readonly durationMs: number | null;
  readonly stdoutFile: string | null;
  readonly stderrFile: string | null;
}

/**
 * The run records. C1 `RunRecordStore.list` (the records) and `RunRecords` (target and detail text); C5
 * `RunMonitorService` for `hasActive`, `cancel` and `refresh`; C1 `RunExportService.export`.
 */
export interface RunsPort {
  /** Newest first, at most `limit`. Records that cannot be read are left out. */
  list(limit: number): Promise<readonly RunEntry[]>;
  /** The record of one run, or `undefined`. */
  find(runId: string): Promise<RunEntry | undefined>;
  /** Whether a record is `queued` or `running`. Reads files and starts no process. */
  hasActive(): Promise<boolean>;
  cancel(runId: string): Promise<{ ok: boolean; message?: string }>;
  refresh(runId: string): Promise<{ ok: boolean; message?: string }>;
  /** Export for acadus-kb: the project-relative path written, or the refusal. */
  export(runId: string): Promise<{ ok: true; path: string } | { ok: false; message: string }>;
}

/** What `experiment list` answered: the entries, or the reason it could not (acadus-exp missing, a crash). */
export interface ExperimentListResult {
  readonly entries: readonly ExperimentEntry[];
  readonly error?: string;
}

/** C5 `ExperimentService` (acadus-exp `experiment` commands) and `ExecutionService.runnerKind`. */
export interface ExperimentsPort {
  /** Whether the project's runner is acadus-exp. The view asks acadus-exp nothing otherwise. */
  runnerIsExp(): boolean;
  list(): Promise<ExperimentListResult>;
  status(id: string): Promise<{ status: ExperimentStatus } | { error: string }>;
  compare(id: string): Promise<{ comparison: ExperimentComparison } | { error: string }>;
  /** Whether any experiment has a run in flight, read from the state files. */
  inFlight(): Promise<boolean>;
  /** The project-relative path of the experiment's YAML file, or `undefined` when it does not exist. */
  filePath(id: string): Promise<string | undefined>;
  /** Start the experiment (`experiment run`). Resolves when it was started, or with the error. */
  run(id: string): Promise<ActionOutcome>;
  cancel(id: string): Promise<ActionOutcome>;
  aggregate(
    id: string,
  ): Promise<
    | { ok: true; runs: number; configurations: number; path: string; unchanged: boolean }
    | { ok: false; message: string }
  >;
  /** C5 `ExperimentPromotion`: declare the value as an artifact and return the snippet to insert. */
  promote(
    request: PromoteRequest,
  ): Promise<{ ok: true; artifactId: string; snippet: string } | { ok: false; message: string }>;
  /** C5 and C6: record the experiment as one result in the knowledge base. */
  recordResult(id: string): Promise<ActionOutcome>;
}

export interface ActionOutcome {
  readonly ok: boolean;
  readonly message?: string;
}

/** What to promote: a statistic of a comparison row (a configuration and metric), or the value of one run. */
export interface PromoteRequest {
  readonly experimentId: string;
  readonly metric: string;
  readonly configId?: string;
  readonly runId?: string;
  /** `mean`, `std`, `min` or `max`, for a comparison row. */
  readonly statistic?: string;
  /** The number format of the value in the manuscript, for example `%.3f`; empty for the default. */
  readonly format?: string;
}

/** The result of `ZoteroAdapter.testConnection`. */
export interface ZoteroConnection {
  readonly connected: boolean;
  readonly detail: string;
}

export interface ZoteroItemsResult {
  readonly items: readonly ZoteroItem[];
  readonly truncated?: boolean;
  readonly error?: string | null;
}

/** C7 `ZoteroAdapter`: `testConnection`, `fetchLibraries`, `fetchCollections`, `fetchCollectionItems`, `searchItems`. */
export interface ZoteroLibraryPort {
  testConnection(): Promise<ZoteroConnection>;
  libraries(): Promise<readonly ZoteroLibrary[]>;
  collections(library: ZoteroLibrary): Promise<readonly ZoteroCollection[]>;
  collectionItems(library: ZoteroLibrary, collection: ZoteroCollection): Promise<ZoteroItemsResult>;
  search(library: ZoteroLibrary, query: string): Promise<ZoteroItemsResult>;
  /** The `zotero://` link of an item, for Open in Zotero. */
  itemLink(library: ZoteroLibrary, key: string): string;
}

/** C7 `BibSyncService`: `trackedReferences`, `detectConflicts`, `bibFilePath`, `isBibliographyDeclared`. */
export interface BibliographyPort {
  tracked(): Promise<readonly TrackedReference[]>;
  conflicts(): Promise<readonly BibConflict[]>;
  /** The file name of the first declared `.bib` file, or `undefined`. */
  bibName(): Promise<string | undefined>;
  isBibliographyDeclared(): Promise<boolean>;
  /** C7 `BibSyncService.addReferences`: one outcome per item, written in one `.bib` write. */
  add(items: readonly ZoteroItem[]): Promise<readonly BibSyncOutcome[]>;
  /** C7 `BibSyncService.removeReference`. */
  remove(citeKey: string): Promise<BibSyncOutcome>;
}

/** C5 target catalog (`acadus-exp targets list` and `targets check`). */
export interface TargetsPort {
  list(): Promise<ExpTargetList>;
  check(target: string | null): Promise<ExpTargetCheck>;
}

/** Everything the views read from outside core's graph and staleness ports. */
export interface ViewPorts {
  readonly facts: FactsPort;
  readonly runs: RunsPort;
  readonly experiments: ExperimentsPort;
  readonly zotero: ZoteroLibraryPort;
  readonly bibliography: BibliographyPort;
  readonly targets: TargetsPort;
}

export type { ConfigurationSummary };
