import * as vscode from 'vscode';
import { severityIcon } from '../icons';
import {
  buildIssues,
  groupIssues,
  type Issue,
  type IssueGroup,
  type IssueRow,
} from '../model/issues';
import type { ProjectHub } from '../ProjectHub';

export const OPEN_ISSUE_COMMAND = 'acadus.issues.openIssue';

/** The one-time tip of the Issues view (parity item XC-26). */
export const ISSUES_HINT =
  'Click a result to open it in the manuscript. Right-click for Explain Freshness. The play button in the title bar of this view regenerates everything stale.';

/** What the view says when there is nothing to list (parity items PRV-35 and XC-59). */
export const ISSUES_EMPTY = 'Everything is up to date. Nothing is stale, unbound, or broken.';

/**
 * The message line of the Issues view after a rebuild. With no issues it is the empty text, once the project's state
 * is live (before that the list is empty only because nothing was computed). With a stale artifact it is the one-time
 * hint, when the view is showing and the hint was not shown before; any other message goes away.
 */
export function issuesMessage(
  current: string | undefined,
  issues: readonly { kind: string }[],
  options: { live: boolean; visible: boolean; takeHint(): boolean },
): string | undefined {
  if (issues.length === 0) return options.live ? ISSUES_EMPTY : undefined;
  if (!issues.some((issue) => issue.kind === 'stale')) return undefined;
  if (current === ISSUES_HINT) return current;
  if (options.visible && options.takeHint()) return ISSUES_HINT;
  return undefined;
}

/**
 * The Issues view as a native list (parity item PRV-35): manifest problems, stale artifacts, unknown ids and unused
 * artifacts, in the Kotlin order. The count is the badge of the view.
 */
export class IssuesTreeProvider implements vscode.TreeDataProvider<IssueRow>, vscode.Disposable {
  private issues: readonly Issue[] = [];
  private rows: readonly IssueRow[] = [];
  private readonly emitter = new vscode.EventEmitter<IssueRow | undefined>();
  private readonly changeCount = new vscode.EventEmitter<readonly Issue[]>();
  private readonly subscriptions: vscode.Disposable[] = [];

  readonly onDidChangeTreeData = this.emitter.event;
  /** Fires with the issues each time they were rebuilt. */
  readonly onDidRebuild = this.changeCount.event;

  constructor(private readonly hub: ProjectHub) {
    this.subscriptions.push(
      hub.onDidChangeSnapshot(() => this.rebuild()),
      hub.onDidChangeProject(() => this.rebuild()),
    );
    this.rebuild();
  }

  /** Every issue, one per artifact, problem or binding (the groups of the view unfolded). */
  get current(): readonly Issue[] {
    return this.issues;
  }

  private rebuild(): void {
    const context = this.hub.context;
    this.issues = context ? buildIssues(context.model.snapshot) : [];
    this.rows = groupIssues(this.issues);
    this.emitter.fire(undefined);
    this.changeCount.fire(this.issues);
  }

  getChildren(element?: IssueRow): IssueRow[] {
    if (!element) return [...this.rows];
    return element.kind === 'group' ? [...element.issues] : [];
  }

  getTreeItem(row: IssueRow): vscode.TreeItem {
    return row.kind === 'group' ? groupItem(row) : issueItem(row);
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
    this.emitter.dispose();
    this.changeCount.dispose();
  }
}

function issueItem(issue: Issue): vscode.TreeItem {
  const item = new vscode.TreeItem(issue.label, vscode.TreeItemCollapsibleState.None);
  item.id = issue.id;
  if (issue.description !== '') item.description = issue.description;
  item.iconPath = severityIcon(issue.severity);
  item.contextValue = `issue.${issue.kind === 'unknown-id' ? 'unknownId' : issue.kind}`;
  item.command = { command: OPEN_ISSUE_COMMAND, title: 'Open', arguments: [issue] };
  item.tooltip = issue.description === '' ? issue.label : `${issue.label}: ${issue.description}`;
  item.accessibilityInformation = {
    label: `${issue.severity}: ${issue.label}${issue.description === '' ? '' : `, ${issue.description}`}`,
    role: 'treeitem',
  };
  return item;
}

function groupItem(group: IssueGroup): vscode.TreeItem {
  const item = new vscode.TreeItem(group.label, vscode.TreeItemCollapsibleState.Collapsed);
  item.id = group.id;
  item.description = group.description;
  item.iconPath = severityIcon('warning');
  item.contextValue = 'issue.staleGroup';
  item.tooltip = `${group.label}: ${group.description}. Expand to see each result.`;
  item.accessibilityInformation = {
    label: `warning: producer ${group.label}, ${group.description}`,
    role: 'treeitem',
  };
  return item;
}

/** The text of the view badge for `count` issues. */
export function issuesBadge(count: number): vscode.ViewBadge | undefined {
  if (count === 0) return undefined;
  return { value: count, tooltip: count === 1 ? '1 issue' : `${count} issues` };
}
