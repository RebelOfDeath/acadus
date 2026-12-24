import {
  type CheckedRule,
  checkRules,
  type RuleContext,
  staleReasonLabel,
  staleReasonWireName,
  type StaleReason,
} from '@acadus/core';
import type { BindingSpan } from './scan';

/**
 * What the editor providers know about one artifact, copied out of the graph, the staleness snapshot and the
 * value cache. Plain data: a provider reads it without touching a file or a service.
 */
export interface ArtifactView {
  readonly id: string;
  readonly kind: 'figure' | 'value';
  readonly path: string;
  readonly producerId: string;
  /** `producer.runSummary`: the script, or what a `run:` block runs. */
  readonly producerSummary: string;
  readonly inputs: readonly string[];
  /** `NONE` for a fresh artifact and for one whose staleness was not computed yet. */
  readonly reason: StaleReason;
  /** The value as the manuscript would show it, for a value artifact whose output can be read. */
  readonly value: string | undefined;
  /** The fingerprint of the producer's last run, when there is one. */
  readonly fingerprint:
    { readonly commit: string | null; readonly producedAt: string | null } | undefined;
  /** The warning text when a newer finished result of the same experiment configuration exists. */
  readonly superseded: string | undefined;
}

export interface EditorSnapshot {
  /** Raised on every change, so a provider can tell that what it saw is out of date. */
  readonly version: number;
  /**
   * False until the graph and the staleness of the project were read once (the startup steps). Before that an
   * empty snapshot would make every binding look unknown, so providers show nothing.
   */
  readonly ready: boolean;
  readonly artifacts: ReadonlyMap<string, ArtifactView>;
  /** The raw values and the accepted rules that the text rules of a document are tested against. */
  readonly rules?: RuleContext | undefined;
}

export const EMPTY_SNAPSHOT: EditorSnapshot = { version: 0, ready: false, artifacts: new Map() };

/** The kinds of problem the editor reports on a binding. */
export type ProblemKind = 'unknown' | 'stale' | 'superseded';

export interface BindingProblem {
  readonly kind: ProblemKind;
  readonly severity: 'warning';
  readonly message: string;
  /** `unknown_artifact`, the lower-case staleness reason, or `superseded`. */
  readonly code: string;
  readonly span: BindingSpan;
  readonly artifactId: string;
  readonly producerId: string | undefined;
  readonly reason: StaleReason;
}

/** Kotlin `inspection.unknownArtifactId`. */
export function unknownArtifactMessage(id: string): string {
  return `Unknown artifact id: ${id}`;
}

/** The text of the stale artifact inspection per reason (MAN-25); `undefined` for a fresh artifact. */
export function staleMessage(reason: StaleReason): string | undefined {
  switch (reason) {
    case 'INPUT_CHANGED':
    case 'FINGERPRINT_VERSION':
    case 'OUTPUT_MISSING':
    case 'NEVER_PRODUCED':
      return 'Artifact is out of date with its producing code';
    case 'VALUE_MISMATCH':
      return 'Value does not match its source artifact';
    case 'OUTPUT_DRIFTED':
      return 'Output changed outside Acadus';
    case 'NONE':
      return undefined;
  }
}

/**
 * The problem text of a stale binding. Kotlin: `staleMessage` in `LaTeXStaleArtifactInspection`. Reasons that mean the
 * producer has to run again name the reason and the way out; a mismatch or drift keeps its own sentence.
 */
export function staleProblemMessage(
  id: string,
  reason: StaleReason,
  producerId: string | undefined,
  fallback: string,
): string {
  const producer = producerId ?? 'unknown';
  if (fallback !== 'Artifact is out of date with its producing code')
    return `${fallback}: ${id} (producer ${producer})`;
  const why = staleReasonLabel(reason);
  return `${id} is out of date: ${why.charAt(0).toLowerCase()}${why.slice(1)}. Its producer is ${producer}; regenerate it from the Acadus view or the Regenerate code lens.`;
}

/** An ISO instant as a short local date and time ("21 Dec 2026, 14:48"); the ISO text when it does not parse. */
export function readableTime(iso: string, locale?: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(date);
}

/**
 * The problems of the bindings in a document: the stale artifact inspection (MAN-25) and the superseded
 * result inspection (MAN-26). One span can have both: a stale value of an experiment that a newer run
 * supersedes. Superseded results concern value macros only.
 */
export function problemsFor(
  spans: readonly BindingSpan[],
  snapshot: EditorSnapshot,
): BindingProblem[] {
  const problems: BindingProblem[] = [];
  if (!snapshot.ready) return problems;
  for (const span of spans) {
    const artifact = snapshot.artifacts.get(span.id);
    if (!artifact) {
      problems.push({
        kind: 'unknown',
        severity: 'warning',
        message: unknownArtifactMessage(span.id),
        code: 'unknown_artifact',
        span,
        artifactId: span.id,
        producerId: undefined,
        reason: 'NONE',
      });
      continue;
    }
    const message = staleMessage(artifact.reason);
    if (message !== undefined) {
      problems.push({
        kind: 'stale',
        severity: 'warning',
        // Which result, why, and from which producer, as the Kotlin inspection says it: ten stale numbers are
        // ten rows in the Problems panel, and the rows must tell them apart.
        message: staleProblemMessage(artifact.id, artifact.reason, artifact.producerId, message),
        code: staleReasonWireName(artifact.reason),
        span,
        artifactId: span.id,
        producerId: artifact.producerId,
        reason: artifact.reason,
      });
    }
    if (span.kind === 'value' && artifact.superseded !== undefined) {
      problems.push({
        kind: 'superseded',
        severity: 'warning',
        message: artifact.superseded,
        code: 'superseded',
        span,
        artifactId: span.id,
        producerId: artifact.producerId,
        reason: artifact.reason,
      });
    }
  }
  return problems;
}

export interface RuleProblem {
  readonly rule: CheckedRule;
  /** `text_rule_broken`, `text_rule_needs_review`, and so on; `text_rule_same_print` for a warning. */
  readonly code: string;
  readonly message: string;
  /** A rule to review and a pair that prints the same are hints; the rest are warnings. */
  readonly severity: 'warning' | 'information';
  readonly start: number;
  readonly end: number;
}

/** The problems of the text rules (`% acadus:holds`) in a document. Nothing for a rule that holds and is accepted. */
export function ruleProblemsFor(text: string, snapshot: EditorSnapshot): RuleProblem[] {
  if (!snapshot.ready || !snapshot.rules || !text.includes('acadus:holds')) return [];
  return checkRules(text, snapshot.rules).flatMap((rule) => {
    const { commentStart, end } = rule.comment;
    const problems: RuleProblem[] = [];
    if (rule.state !== 'holds') {
      problems.push({
        rule,
        code: `text_rule_${rule.state}`,
        message: rule.message,
        severity: rule.state === 'needs_review' ? 'information' : 'warning',
        start: Math.min(rule.errorAt ?? commentStart, Math.max(commentStart, end - 1)),
        end,
      });
    }
    for (const message of rule.warnings) {
      problems.push({
        rule,
        code: 'text_rule_same_print',
        message,
        severity: 'information',
        start: commentStart,
        end,
      });
    }
    return problems;
  });
}

/** The tooltip of the gutter marker (MAN-21), line by line. Kotlin: `LaTeXProvenanceLineMarkerProvider`. */
export function provenanceLines(artifact: ArtifactView): string[] {
  const lines: string[] = [];
  if (artifact.value !== undefined) lines.push(`${artifact.id} = ${artifact.value}`, '');
  lines.push(`Produced by: ${artifact.producerSummary}`);
  lines.push(`Inputs: ${artifact.inputs.join(', ')}`);
  lines.push(`Output: ${artifact.path}`);
  if (artifact.fingerprint) {
    lines.push(`Last produced at commit: ${artifact.fingerprint.commit?.slice(0, 7) ?? 'unknown'}`);
    if (artifact.fingerprint.producedAt !== null) {
      lines.push(`Produced: ${readableTime(artifact.fingerprint.producedAt)}`);
    }
  }
  if (artifact.reason !== 'NONE') lines.push('', staleReasonLabel(artifact.reason));
  return lines;
}

/** What a hover over a binding shows (MAN-21, MAN-22, MAN-23 merged into one provider). */
export interface HoverModel {
  readonly id: string;
  /** The first block: `**id** = value`, or what is missing. */
  readonly headline: HoverHeadline;
  /** The content line of the documentation popup. */
  readonly content: string;
  /** The provenance block of the marker tooltip; empty for an unknown id. */
  readonly provenance: readonly string[];
  readonly reason: StaleReason;
  readonly superseded: string | undefined;
  readonly producerId: string | undefined;
}

export type HoverHeadline =
  | { readonly type: 'value'; readonly value: string }
  | { readonly type: 'pending' }
  | { readonly type: 'figure' }
  | { readonly type: 'unknown' };

/**
 * The hover for a binding. A value macro shows `id = value` and the file the value comes from; a value that
 * cannot be read yet says so and points to Regenerate All Stale (MAN-22, MAN-23); an unknown id says to check
 * the manifest; a figure comment shows the provenance block only. Anything stale gets its reason last.
 */
export function hoverFor(span: BindingSpan, snapshot: EditorSnapshot): HoverModel | undefined {
  if (!snapshot.ready) return undefined;
  const artifact = snapshot.artifacts.get(span.id);
  if (!artifact) {
    return {
      id: span.id,
      headline: { type: 'unknown' },
      content: 'Unknown artifact, check manifest.yaml',
      provenance: [],
      reason: 'NONE',
      superseded: undefined,
      producerId: undefined,
    };
  }
  const provenance = provenanceLines(artifact);
  if (artifact.kind === 'figure') {
    return {
      id: span.id,
      headline: { type: 'figure' },
      content: `Figure from ${artifact.path}`,
      provenance,
      reason: artifact.reason,
      superseded: artifact.superseded,
      producerId: artifact.producerId,
    };
  }
  const headline: HoverHeadline =
    artifact.value !== undefined ? { type: 'value', value: artifact.value } : { type: 'pending' };
  return {
    id: span.id,
    headline,
    content:
      artifact.value !== undefined
        ? `Value from ${artifact.path}`
        : 'Not yet computed, run Regenerate All Stale',
    provenance,
    reason: artifact.reason,
    superseded: artifact.superseded,
    producerId: artifact.producerId,
  };
}

/** The text of an inlay hint for a value macro, shortened when the value is long. `undefined` for no hint. */
export const MAX_HINT_LENGTH = 40;

export interface InlayHintModel {
  /** Offset after the closing brace. */
  readonly offset: number;
  readonly label: string;
  /** The whole value when the label was shortened. */
  readonly tooltip: string | undefined;
}

/** The inlay hints for the value macros of a document (MAN-24): `= value` after the closing brace. */
export function inlayHintsFor(
  spans: readonly BindingSpan[],
  snapshot: EditorSnapshot,
): InlayHintModel[] {
  const hints: InlayHintModel[] = [];
  for (const span of spans) {
    if (span.kind !== 'value') continue;
    const artifact = snapshot.artifacts.get(span.id);
    if (!artifact || artifact.kind !== 'value' || artifact.value === undefined) continue;
    const single = artifact.value.replace(/\s+/g, ' ').trim();
    const label =
      single.length > MAX_HINT_LENGTH ? `${single.slice(0, MAX_HINT_LENGTH - 1)}…` : single;
    hints.push({
      offset: span.end,
      label: `= ${label}`,
      tooltip: label === single ? undefined : `${span.id} = ${artifact.value}`,
    });
  }
  return hints;
}

/** The marker of a binding in the gutter: fresh or stale. Only artifacts that the manifest declares get one. */
export type GutterState = 'fresh' | 'stale';

export interface GutterMarker {
  readonly span: BindingSpan;
  readonly state: GutterState;
}

export function guttersFor(
  spans: readonly BindingSpan[],
  snapshot: EditorSnapshot,
): GutterMarker[] {
  const markers: GutterMarker[] = [];
  for (const span of spans) {
    const artifact = snapshot.artifacts.get(span.id);
    if (!artifact) continue;
    markers.push({ span, state: artifact.reason === 'NONE' ? 'fresh' : 'stale' });
  }
  return markers;
}

/** The value macros whose artifact is stale, for the background tint (MAN-22 proposal). */
export function staleValueSpans(
  spans: readonly BindingSpan[],
  snapshot: EditorSnapshot,
): BindingSpan[] {
  return spans.filter((span) => {
    if (span.kind !== 'value') return false;
    const artifact = snapshot.artifacts.get(span.id);
    return artifact !== undefined && artifact.reason !== 'NONE';
  });
}

/** The actions a CodeLens can offer. `args` go to the command. */
export type LensAction =
  | { readonly type: 'regenerate'; readonly artifactId: string; readonly producerId: string }
  | { readonly type: 'propagate'; readonly producerId: string }
  | { readonly type: 'explain'; readonly producerId: string }
  | { readonly type: 'goToProducer'; readonly artifactId: string }
  | { readonly type: 'updateToLatest'; readonly artifactId: string };

export interface LensModel {
  /** The offset the lens sits on: the start of the binding. */
  readonly offset: number;
  readonly actions: readonly LensAction[];
}

/** How many lenses to show: where something needs attention (and figures), all known bindings, or none. */
export type CodeLensMode = 'attention' | 'all' | 'off';

/**
 * The code lenses of a document (MAN-21, RUN-44). A stale binding offers Regenerate and Propagate, Explain
 * Freshness and Go to Producer; one whose output drifted also offers Use Current Outputs; a superseded value
 * offers the update. In the `attention` mode a fresh value macro has no lens (a paper holds dozens, and a lens
 * adds a line above each), and a figure comment gets Explain Freshness and Go to Producer; `all` gives every
 * known binding the same two. In the attention mode the bindings of one producer in one paragraph share a lens (above the first); in `all` mode those on one line do.
 */
export function lensesFor(
  spans: readonly BindingSpan[],
  snapshot: EditorSnapshot,
  lineOf: (offset: number) => number,
  mode: CodeLensMode = 'attention',
  /** The paragraph of an offset (blank lines separate paragraphs). Defaults to the line. */
  paragraphOf: (offset: number) => number = lineOf,
): LensModel[] {
  if (mode === 'off') return [];
  const lenses: LensModel[] = [];
  const seen = new Set<string>();
  for (const span of spans) {
    const artifact = snapshot.artifacts.get(span.id);
    if (!artifact) continue;
    // In the attention mode a producer gets one lens per paragraph, so a paragraph full of stale numbers
    // has one row of actions above it and not one above each line.
    const place =
      mode === 'all' || span.kind === 'figure' ? lineOf(span.start) : paragraphOf(span.start);
    const key = `${place}:${artifact.producerId}:${span.kind}`;
    if (seen.has(key)) continue;
    const stale = artifact.reason !== 'NONE';
    const superseded = span.kind === 'value' && artifact.superseded !== undefined;
    const wanted = stale || superseded || span.kind === 'figure' || mode === 'all';
    if (!wanted) continue;
    seen.add(key);
    const actions: LensAction[] = [];
    if (stale) {
      actions.push({
        type: 'regenerate',
        artifactId: artifact.id,
        producerId: artifact.producerId,
      });
    }
    if (artifact.reason === 'OUTPUT_DRIFTED') {
      actions.push({ type: 'propagate', producerId: artifact.producerId });
    }
    if (superseded) actions.push({ type: 'updateToLatest', artifactId: artifact.id });
    actions.push({ type: 'explain', producerId: artifact.producerId });
    actions.push({ type: 'goToProducer', artifactId: artifact.id });
    lenses.push({ offset: span.start, actions });
  }
  return lenses;
}
