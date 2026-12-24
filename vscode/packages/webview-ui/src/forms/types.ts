// Data that goes into each form and the values that come out. Types only (no DOM types), shared by the
// extension and the webview.

export type ArtifactKindName = 'figure' | 'value';

/** A paper template as the Initialize form lists it. */
export interface TemplateInfo {
  id: string;
  name: string;
  /** One or two sentences about the venue and what the template brings. */
  description: string;
  /** Files the template puts into the manuscript folder, for the details line. */
  files: string[];
}

export interface InitializeValues {
  manuscriptRoot: string;
  paperTemplate: string;
  createExampleProducer: boolean;
  initGit: boolean;
  appendRequirements: boolean;
  gitignoreArtifacts: boolean;
  connectOverleaf: boolean;
}

/** A manuscript in the folder: `paper` and `paper/main.tex`, or `.` and `main.tex`. */
export interface FoundManuscript {
  root: string;
  document: string;
}

export interface InitializeData {
  templates: TemplateInfo[];
  /** The values the form starts with. The plugin's defaults fill what is missing. */
  initial?: Partial<InitializeValues>;
  /** The manuscript that is already in the folder. The form offers it first. */
  found?: FoundManuscript;
  /** Name of the folder that is initialised, shown in the heading. */
  folderName?: string;
}

/** What the scaffold would do, grouped as the plugin's preview does (SUP-02). */
export interface InitializePreview {
  /** Paths that do not exist yet. */
  create: string[];
  /** Existing files that get a section added. */
  extend: string[];
  /** Existing paths that stay as they are. */
  keep: string[];
}

/** The answer to the form's `preview` request: the groups, or `undefined` when the dry run failed. */
export type InitializePreviewReply = InitializePreview | undefined;

export interface ArtifactCandidateData {
  suggestedId: string;
  kind: ArtifactKindName;
  /** Project-relative path found in the call. */
  path: string;
}

export interface RegisterProducerData {
  /** Script path relative to the folder, with `/`. */
  scriptPath: string;
  candidates: ArtifactCandidateData[];
}

export interface DeclaredArtifactValues {
  id: string;
  kind: ArtifactKindName;
  path: string;
  selector: string | null;
  format: string | null;
}

export interface RegisterProducerValues {
  producerId: string;
  /** Only the rows that were checked, trimmed. May be empty. */
  artifacts: DeclaredArtifactValues[];
}

export interface DeclareArtifactData {
  scriptPath: string;
  candidate: ArtifactCandidateData;
}

export interface DeclareArtifactValues {
  producerId: string;
  artifact: DeclaredArtifactValues;
  extraInputs: string[];
}

export interface ExplainFreshnessData {
  producerId: string;
  /** The text the plugin shows in its preformatted label: one line per artifact, then the inputs line. */
  text: string;
  /** Input paths with the current hash prefix, or `missing`. */
  inputs: { path: string; hash: string }[];
  /** A fingerprint recorded elsewhere or by a newer Acadus: the view offers Regenerate (decision L2). */
  offerRegenerate?: boolean;
}

export interface SkillView {
  id: string;
  displayName: string;
  summary: string;
  sourceName: string | null;
  sourceUrl: string | null;
  license: string | null;
  installed: boolean;
}

export interface SkillRegistryData {
  /** `undefined` when no project is open. */
  skills: SkillView[] | undefined;
}

export interface RecordResultData {
  experimentId: string;
  /** The idea version the experiment tests, or empty when none is declared. */
  idea: string;
  finished: number;
  planned: number;
  outcomes: string[];
}

export interface RecordResultValues {
  outcome: string;
  statement: string;
  tests: string;
}

export interface FeedbackDraftView {
  /** `edit` changes the statement of an idea; `suggest` proposes a new item. */
  kind: 'edit' | 'suggest';
  ideaId: string;
  type: string;
  label: string;
  statement: string;
  rationale: string;
}

export interface FeedbackData {
  drafts: FeedbackDraftView[];
}

export interface FeedbackValues {
  /** The drafts that stayed checked, with the text as edited. */
  drafts: { index: number; label: string; statement: string; rationale: string }[];
}

/** Which form a webview shows, with its data. */
export type FormInit =
  | { kind: 'initialize'; title: string; data: InitializeData }
  | { kind: 'registerProducer'; title: string; data: RegisterProducerData }
  | { kind: 'declareArtifact'; title: string; data: DeclareArtifactData }
  | { kind: 'explainFreshness'; title: string; data: ExplainFreshnessData }
  | { kind: 'skillRegistry'; title: string; data: SkillRegistryData }
  | { kind: 'recordResult'; title: string; data: RecordResultData }
  | { kind: 'feedback'; title: string; data: FeedbackData };

export type FormKind = FormInit['kind'];
