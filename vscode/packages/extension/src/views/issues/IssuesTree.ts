import * as vscode from 'vscode';
import { severityIcon } from '../icons';
import { buildIssues, type Issue } from '../model/issues';
import type { ProjectHub } from '../ProjectHub';

export const OPEN_ISSUE_COMMAND = 'acadus.issues.openIssue';

/** The one-time tip of the Issues view (parity item XC-26). */
export const ISSUES_HINT =
  'Click an artifact to open it in the manuscript, right-click for Explain Freshness, or regenerate everything stale with the play button in the header.';

/**
 * The Issues view as a native list (parity item PRV-35): manifest problems, stale artifacts, unknown ids and unused
 * artifacts, in the Kotlin order. The count is the badge of the view.
 */
export class IssuesTreeProvider implements vscode.TreeDataProvider<Issue>, vscode.Disposable {
  private issues: readonly Issue[] = [];
  private readonly emitter = new vscode.EventEmitter<Issue | undefined>();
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

  get current(): readonly Issue[] {
    return this.issues;
  }

  private rebuild(): void {
    const context = this.hub.context;
    this.issues = context ? buildIssues(context.model.snapshot) : [];
    this.emitter.fire(undefined);
    this.changeCount.fire(this.issues);
  }

  getChildren(element?: Issue): Issue[] {
    return element ? [] : [...this.issues];
  }

  getTreeItem(issue: Issue): vscode.TreeItem {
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

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
    this.emitter.dispose();
    this.changeCount.dispose();
  }
}

/** The text of the view badge for `count` issues. */
export function issuesBadge(count: number): vscode.ViewBadge | undefined {
  if (count === 0) return undefined;
  return { value: count, tooltip: count === 1 ? '1 issue' : `${count} issues` };
}
