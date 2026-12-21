/**
 * The plain logic of the MCP Apps cards: reading tool results, grouping stale results, the word diff of a
 * proposed rewrite and the arguments of the tool calls the cards make. No DOM, so the tests run it in Node
 * and the cards' browser bundle imports it.
 */

/** The parts of an MCP `CallToolResult` the cards read. */
export interface ToolResultLike {
  content?: readonly { type: string; text?: string }[];
  structuredContent?: unknown;
  isError?: boolean;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

/** The JSON object a tool returned, or the text of its error. */
export function parseToolResult<T = Record<string, unknown>>(result: ToolResultLike): Parsed<T> {
  const text = (result.content ?? [])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('');
  if (result.isError === true) {
    return { ok: false, message: text.trim() === '' ? 'The tool failed.' : text };
  }
  const structured = result.structuredContent;
  if (structured !== null && typeof structured === 'object' && !Array.isArray(structured)) {
    return { ok: true, value: structured as T };
  }
  try {
    const value: unknown = JSON.parse(text);
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      return { ok: true, value: value as T };
    }
  } catch {
    // Not JSON: fall through.
  }
  return { ok: false, message: text.trim() === '' ? 'The tool returned no data.' : text };
}

// The result shapes of the tools the cards show (see packages/core/src/ops).

export interface StaleArtifact {
  artifactId: string;
  producerId: string | null;
  reason: string;
}

export interface StatusResult {
  acadusEnabled: boolean;
  projectDir: string;
  producerCount: number;
  artifactCount: number;
  staleArtifacts: StaleArtifact[];
  problems: string[];
  pdfCurrent: boolean | null;
  pendingRewrites: number;
}

export interface Rewrite {
  rewriteId: string;
  artifactId: string;
  file: string;
  line: number | null;
  original: string;
  proposed: string;
}

export interface RunReport {
  producerId: string;
  succeeded: boolean;
  notRunReason?: string | null;
  changedArtifacts?: string[];
}

export interface RegenerationResult {
  runs: RunReport[];
  proposedRewrites: Rewrite[];
  remainingStale: StaleArtifact[];
  valueChanges?: { artifactId: string }[];
}

export interface RewriteDecision {
  rewriteId: string;
  applied: boolean;
  reason: string | null;
}

export interface FreshnessReport {
  producerId: string;
  inputs: { path: string; currentHash: string }[];
  inputsHashMatches: boolean;
  artifacts: StaleArtifact[];
  lastProduced: { commit: string | null; at: string | null; dirtyWorkingTree: boolean } | null;
}

export function isStatus(value: unknown): value is StatusResult {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as StatusResult).acadusEnabled === 'boolean'
  );
}

export function isRegeneration(value: unknown): value is RegenerationResult {
  return (
    value !== null && typeof value === 'object' && Array.isArray((value as RegenerationResult).runs)
  );
}

/** The rewrites of a list or regeneration result. */
export function rewritesOf(value: unknown): Rewrite[] | null {
  if (value === null || typeof value !== 'object') return null;
  const record = value as { rewrites?: unknown; proposedRewrites?: unknown };
  if (Array.isArray(record.rewrites)) return record.rewrites as Rewrite[];
  if (Array.isArray(record.proposedRewrites)) return record.proposedRewrites as Rewrite[];
  return null;
}

/**
 * The label of a stale reason as the tools send it (`input_changed`). The same texts as
 * `staleReasonLabel` of core, which the tests check.
 */
export function reasonLabel(reason: string): string {
  switch (reason) {
    case 'input_changed':
      return 'Input changed';
    case 'output_missing':
      return 'Output file missing';
    case 'never_produced':
      return 'Never produced';
    case 'value_mismatch':
      return 'Value mismatch';
    case 'output_drifted':
      return 'Output changed outside Acadus';
    case 'fingerprint_version':
      return 'Fingerprint from a newer Acadus';
    case 'fresh':
      return 'Current';
    default:
      return reason.replace(/_/g, ' ');
  }
}

export interface ProducerGroup {
  /** `null` for results no producer declares. */
  producerId: string | null;
  artifacts: { artifactId: string; reason: string; label: string }[];
}

/** Stale results grouped by producer, in the order the producers first appear. */
export function groupStale(stale: readonly StaleArtifact[]): ProducerGroup[] {
  const groups = new Map<string | null, ProducerGroup>();
  for (const item of stale) {
    const key = item.producerId ?? null;
    let group = groups.get(key);
    if (group === undefined) {
      group = { producerId: key, artifacts: [] };
      groups.set(key, group);
    }
    group.artifacts.push({
      artifactId: item.artifactId,
      reason: item.reason,
      label: reasonLabel(item.reason),
    });
  }
  return [...groups.values()];
}

/** The last segment of a path, for the card's title. */
export function projectName(projectDir: string): string {
  const parts = projectDir.split(/[\\/]+/).filter((part) => part !== '');
  return parts.at(-1) ?? projectDir;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The one line under the status card's title. */
export function statusHeadline(status: StatusResult): string {
  if (!status.acadusEnabled) return 'This folder is not an Acadus project yet.';
  const stale = status.staleArtifacts.length;
  if (stale === 0) {
    if (status.artifactCount === 0) return 'No results are declared yet.';
    return status.artifactCount === 1
      ? 'The one result is current.'
      : `All ${status.artifactCount} results are current.`;
  }
  const producers = groupStale(status.staleArtifacts).length;
  return `${plural(stale, 'result')} out of date, from ${plural(producers, 'producer')}.`;
}

/** The PDF line of the status card, or `null` when the status has no PDF state. */
export function pdfLine(status: StatusResult): string | null {
  if (status.pdfCurrent === null) return null;
  return status.pdfCurrent ? 'The PDF is current.' : 'The PDF is older than the manuscript.';
}

/** What a regeneration did, in one or two sentences, for the cards' live region. */
export function regenerationSummary(report: RegenerationResult): string {
  const ran = report.runs.filter(
    (run) => run.notRunReason === null || run.notRunReason === undefined,
  );
  const failed = ran.filter((run) => !run.succeeded).map((run) => run.producerId);
  const parts: string[] = [];
  if (ran.length === 0) parts.push('Nothing ran.');
  else if (failed.length === 0) parts.push(`Ran ${plural(ran.length, 'producer')}.`);
  else
    parts.push(
      `Ran ${plural(ran.length, 'producer')}, ${failed.length} failed: ${failed.join(', ')}.`,
    );
  const changes = report.valueChanges?.length ?? 0;
  if (changes > 0) parts.push(`${plural(changes, 'value')} changed.`);
  const rewrites = report.proposedRewrites.length;
  if (rewrites > 0) parts.push(`${plural(rewrites, 'rewrite')} proposed.`);
  if (report.remainingStale.length > 0) {
    parts.push(`${plural(report.remainingStale.length, 'result')} still out of date.`);
  }
  return parts.join(' ');
}

/** The lines of the explanation of one producer. */
export function explainLines(report: FreshnessReport): string[] {
  const lines: string[] = [];
  lines.push(
    report.inputsHashMatches
      ? 'Its inputs match the last run.'
      : 'Its inputs changed since the last run.',
  );
  const last = report.lastProduced;
  if (last === null) {
    lines.push('It has not run yet.');
  } else {
    const when = last.at === null ? 'Last run' : `Last run ${last.at}`;
    const commit = last.commit === null ? '' : ` at commit ${last.commit.slice(0, 7)}`;
    const dirty = last.dirtyWorkingTree ? ', with uncommitted changes' : '';
    lines.push(`${when}${commit}${dirty}.`);
  }
  const missing = report.inputs.filter((input) => input.currentHash === 'missing');
  if (missing.length > 0) {
    lines.push(`Missing inputs: ${missing.map((input) => input.path).join(', ')}.`);
  }
  if (report.inputs.length > 0) {
    lines.push(`Inputs: ${report.inputs.map((input) => input.path).join(', ')}.`);
  }
  return lines;
}

/** `file:line`, or the file when the line is unknown. */
export function location(rewrite: Pick<Rewrite, 'file' | 'line'>): string {
  return rewrite.line === null ? rewrite.file : `${rewrite.file}:${rewrite.line}`;
}

export interface Segment {
  text: string;
  /** Whether the segment differs from the other sentence. */
  changed: boolean;
}

/** Words, numbers (with their decimal point, sign and percent sign), spaces and single other characters. */
export function tokenize(text: string): string[] {
  return text.match(/[-+]?\d[\d.,]*%?|[\p{L}\p{M}]+|\s+|./gsu) ?? [];
}

/**
 * The two sentences of a rewrite cut into segments, with the tokens that differ marked: in a value
 * substitution these are the changed numbers. A longest common subsequence over tokens, which is enough for
 * one sentence.
 */
export function sentenceDiff(
  original: string,
  proposed: string,
): { before: Segment[]; after: Segment[] } {
  const a = tokenize(original);
  const b = tokenize(proposed);
  // lcs[i][j] is the length of the longest common subsequence of a[i..] and b[j..].
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i]![j] =
        a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const keepA = new Array<boolean>(a.length).fill(false);
  const keepB = new Array<boolean>(b.length).fill(false);
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      keepA[i++] = true;
      keepB[j++] = true;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      i++;
    } else {
      j++;
    }
  }
  return { before: segments(a, keepA), after: segments(b, keepB) };
}

/**
 * Adjacent tokens with the same mark joined. Whitespace counts as changed only between two changed tokens,
 * so a highlight never starts or ends with a space.
 */
function segments(tokens: readonly string[], kept: readonly boolean[]): Segment[] {
  const changedToken = tokens.map((_, k) => !kept[k]);
  const marks = tokens.map((token, k) =>
    /^\s+$/.test(token)
      ? (changedToken[k - 1] ?? false) && (changedToken[k + 1] ?? false)
      : changedToken[k]!,
  );
  const out: Segment[] = [];
  tokens.forEach((token, k) => {
    const changed = marks[k]!;
    const last = out.at(-1);
    if (last !== undefined && last.changed === changed) last.text += token;
    else out.push({ text: token, changed });
  });
  return out;
}

/** The arguments of a tool call from a card: the project of the call that opened the card, then `extra`. */
export function callArgs(
  projectPath: string | undefined,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return projectPath === undefined || projectPath === '' ? { ...extra } : { projectPath, ...extra };
}

/** The `projectPath` of a tool's input, when it named one. */
export function projectPathOf(input: Record<string, unknown> | undefined): string | undefined {
  const value = input?.['projectPath'];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** The tool calls the cards make, with their arguments. */
export const cardCalls = {
  status: (project?: string) => ({ name: 'acadus_status', arguments: callArgs(project) }),
  regenerateAll: (project?: string) => ({
    name: 'acadus_regenerate_all_stale',
    arguments: callArgs(project),
  }),
  regenerate: (producerId: string, project?: string) => ({
    name: 'acadus_regenerate',
    arguments: callArgs(project, { producerId }),
  }),
  explain: (producerId: string, project?: string) => ({
    name: 'acadus_explain_freshness',
    arguments: callArgs(project, { producerId }),
  }),
  listRewrites: (project?: string) => ({
    name: 'acadus_list_pending_rewrites',
    arguments: callArgs(project),
  }),
  approve: (rewriteId: string, project?: string) => ({
    name: 'acadus_apply_rewrite',
    arguments: callArgs(project, { rewriteId }),
  }),
  reject: (rewriteId: string, project?: string) => ({
    name: 'acadus_discard_rewrite',
    arguments: callArgs(project, { rewriteId }),
  }),
} as const;

/** What the live region says after a decision on a rewrite. */
export function decisionMessage(
  decision: RewriteDecision,
  rewrite: Pick<Rewrite, 'file' | 'line'> | undefined,
  approved: boolean,
): string {
  const where = rewrite === undefined ? '' : ` in ${location(rewrite)}`;
  if (!approved) return `Rejected the rewrite${where}.`;
  if (decision.applied) return `Applied the rewrite${where}.`;
  return `The rewrite${where} was not applied: ${decision.reason ?? 'no reason given'}.`;
}
