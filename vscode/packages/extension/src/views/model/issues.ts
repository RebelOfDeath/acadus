import type { ProjectSnapshot } from '../ProjectModel';
import { reasonText } from '../reasons';

export type IssueKind = 'problem' | 'stale' | 'unknown-id' | 'unbound';
export type IssueSeverity = 'error' | 'warning' | 'information';

/** One row of the Issues view. Kotlin: `IssuesPanel.Issue`. */
export interface Issue {
  readonly id: string;
  readonly kind: IssueKind;
  readonly severity: IssueSeverity;
  readonly label: string;
  readonly description: string;
  readonly artifactId?: string;
  readonly producerId?: string;
  /** The manuscript file of an unknown id. */
  readonly path?: string;
  readonly offset?: number;
}

/**
 * Everything that needs attention, in the Kotlin order (parity item PRV-35): manifest and graph problems,
 * stale artifacts, bindings whose artifact is not declared (once per id and file), and declared artifacts
 * that nothing uses.
 */
export function buildIssues(snapshot: ProjectSnapshot): Issue[] {
  const issues: Issue[] = [];
  snapshot.problems.forEach((problem, index) => {
    issues.push({
      id: `problem:${index}:${problem.message}`,
      kind: 'problem',
      severity: 'error',
      label: problem.path ? `${problem.message} (${problem.path})` : problem.message,
      description: '',
      path: problem.path ?? undefined,
    });
  });

  const producerOf = new Map<string, string>();
  const declared = new Set<string>();
  for (const producer of snapshot.graph.producers) {
    for (const artifact of producer.artifacts) {
      declared.add(artifact.id);
      producerOf.set(artifact.id, producer.id);
    }
  }

  for (const status of snapshot.stale) {
    if (status.reason === 'NONE') continue;
    const producerId = producerOf.get(status.artifactId);
    issues.push({
      id: `stale:${status.artifactId}`,
      kind: 'stale',
      severity: 'warning',
      label: status.artifactId,
      description: reasonText(status.reason),
      artifactId: status.artifactId,
      ...(producerId ? { producerId } : {}),
    });
  }

  const seenUnknown = new Set<string>();
  for (const binding of snapshot.graph.bindings) {
    if (declared.has(binding.artifactId)) continue;
    const key = `${binding.artifactId}\u0000${binding.manuscriptPath}`;
    if (seenUnknown.has(key)) continue;
    seenUnknown.add(key);
    issues.push({
      id: `unknown:${binding.artifactId}:${binding.manuscriptPath}`,
      kind: 'unknown-id',
      severity: 'error',
      label: binding.artifactId,
      description: `used in ${binding.manuscriptPath}, but not declared in the manifest`,
      path: binding.manuscriptPath,
      offset: binding.startOffset,
    });
  }

  const bound = new Set(snapshot.graph.bindings.map((binding) => binding.artifactId));
  for (const producer of snapshot.graph.producers) {
    for (const artifact of producer.artifacts) {
      if (bound.has(artifact.id)) continue;
      issues.push({
        id: `unbound:${artifact.id}`,
        kind: 'unbound',
        severity: 'information',
        label: artifact.id,
        description: 'declared, but nothing in the manuscript uses it',
        artifactId: artifact.id,
        producerId: producer.id,
      });
    }
  }
  return issues;
}

/**
 * Several stale artifacts of one producer, shown as one row with the artifacts below it. It carries
 * `producerId`, so a command that takes a producer accepts the row as its argument.
 */
export interface IssueGroup {
  readonly kind: 'group';
  readonly id: string;
  readonly producerId: string;
  readonly label: string;
  readonly description: string;
  readonly issues: readonly Issue[];
}

/** A top-level row of the Issues view. An issue row is the {@link Issue} itself, so menus get its ids. */
export type IssueRow = Issue | IssueGroup;

/**
 * The top level of the Issues view: the stale artifacts of a producer that has two or more are folded into one
 * row named for the producer (one edited script makes every result of it stale, and a row per result repeats
 * the same cause). Every other issue keeps its own row, in the order of {@link buildIssues}; a group takes the
 * place of its first artifact.
 */
export function groupIssues(issues: readonly Issue[]): IssueRow[] {
  const staleBy = new Map<string, Issue[]>();
  for (const issue of issues) {
    if (issue.kind !== 'stale' || !issue.producerId) continue;
    const list = staleBy.get(issue.producerId) ?? [];
    list.push(issue);
    staleBy.set(issue.producerId, list);
  }
  const rows: IssueRow[] = [];
  const placed = new Set<string>();
  for (const issue of issues) {
    const producerId = issue.kind === 'stale' ? issue.producerId : undefined;
    const members = producerId ? staleBy.get(producerId) : undefined;
    if (!producerId || !members || members.length < 2) {
      rows.push(issue);
      continue;
    }
    if (placed.has(producerId)) continue;
    placed.add(producerId);
    const reasons = [...new Set(members.map((member) => member.description))];
    const count = `${members.length} results stale`;
    rows.push({
      kind: 'group',
      id: `stale-group:${producerId}`,
      producerId,
      label: producerId,
      description:
        reasons.length === 1 && reasons[0] ? `${count}, ${reasons[0].toLowerCase()}` : count,
      issues: members,
    });
  }
  return rows;
}
