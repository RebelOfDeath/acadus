import * as vscode from 'vscode';
import { FRESHNESS_LOOK } from '@acadus/webview-ui/protocol';
import { freshnessIcon } from '../icons';
import { buildProvenance, type ProvenanceNode } from '../model/provenance';
import type { ProjectHub } from '../ProjectHub';

/** The command a tree item runs on click: it opens what the node stands for. Registered in `commands.ts`. */
export const OPEN_NODE_COMMAND = 'acadus.provenance.openNode';

/**
 * Producers, inputs, artifacts and bindings as a native tree (parity item PRV-34). The nodes are rebuilt from the
 * project snapshot when it changes, with stable ids so the editor keeps what the user expanded. Items open on a
 * single click, as VS Code trees do; the Kotlin plugin used a double click (ACT-49).
 */
export class ProvenanceTreeProvider
  implements vscode.TreeDataProvider<ProvenanceNode>, vscode.Disposable
{
  private nodes: readonly ProvenanceNode[] = [];
  private parents = new Map<string, ProvenanceNode>();
  private readonly emitter = new vscode.EventEmitter<ProvenanceNode | undefined>();
  private readonly subscriptions: vscode.Disposable[] = [];
  private root = '';

  readonly onDidChangeTreeData = this.emitter.event;

  constructor(private readonly hub: ProjectHub) {
    this.subscriptions.push(
      hub.onDidChangeSnapshot(() => this.rebuild()),
      hub.onDidChangeProject(() => this.rebuild()),
    );
    this.rebuild();
  }

  /** The nodes shown, for tests and for reveal. */
  get roots(): readonly ProvenanceNode[] {
    return this.nodes;
  }

  private rebuild(): void {
    const context = this.hub.context;
    this.root = context?.workspace.root ?? '';
    this.nodes = context ? buildProvenance(context.model.snapshot) : [];
    this.parents = new Map();
    const index = (node: ProvenanceNode) => {
      for (const child of node.children) {
        this.parents.set(child.id, node);
        index(child);
      }
    };
    this.nodes.forEach(index);
    this.emitter.fire(undefined);
  }

  getChildren(element?: ProvenanceNode): ProvenanceNode[] {
    return [...(element ? element.children : this.nodes)];
  }

  getParent(element: ProvenanceNode): ProvenanceNode | undefined {
    return this.parents.get(element.id);
  }

  getTreeItem(node: ProvenanceNode): vscode.TreeItem {
    const state =
      node.children.length === 0
        ? vscode.TreeItemCollapsibleState.None
        : node.expanded
          ? vscode.TreeItemCollapsibleState.Expanded
          : vscode.TreeItemCollapsibleState.Collapsed;
    const item = new vscode.TreeItem(node.label, state);
    item.id = node.id;
    if (node.description !== undefined) item.description = node.description;
    item.contextValue = contextValueOf(node);
    item.command = { command: OPEN_NODE_COMMAND, title: 'Open', arguments: [node] };

    switch (node.kind) {
      case 'producer':
        if (node.path) this.useFileIcon(item, node.path);
        else item.iconPath = new vscode.ThemeIcon('terminal');
        break;
      case 'inputs':
        item.iconPath = vscode.ThemeIcon.Folder;
        break;
      case 'input':
      case 'binding':
        if (node.path) this.useFileIcon(item, node.path);
        break;
      case 'artifact':
        item.iconPath = freshnessIcon(node.freshness ?? 'fresh');
        break;
    }
    item.tooltip = tooltipOf(node);
    item.accessibilityInformation = { label: accessibleLabel(node), role: 'treeitem' };
    return item;
  }

  /** The editor draws the icon of the file type for a `resourceUri` and a file icon theme. */
  private useFileIcon(item: vscode.TreeItem, relativePath: string): void {
    item.resourceUri = vscode.Uri.file(`${this.root}/${relativePath}`);
    item.iconPath = vscode.ThemeIcon.File;
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
    this.emitter.dispose();
  }
}

/** `producer`, `artifact` (and `artifact.stale` when out of date), `input`, `inputs`, `binding`. */
export function contextValueOf(node: ProvenanceNode): string {
  if (node.kind === 'artifact') {
    return node.freshness && node.freshness !== 'fresh' ? 'artifact.stale' : 'artifact';
  }
  return node.kind;
}

function tooltipOf(node: ProvenanceNode): vscode.MarkdownString | string {
  const text = new vscode.MarkdownString(undefined, true);
  text.supportThemeIcons = true;
  switch (node.kind) {
    case 'producer':
      text.appendMarkdown(
        `**${escape(node.label)}**\n\n${node.isCommand ? 'Runs a command' : escape(node.description ?? '')}`,
      );
      return text;
    case 'artifact': {
      const look = FRESHNESS_LOOK[node.freshness ?? 'fresh'];
      text.appendMarkdown(
        `**${escape(node.label)}** (${node.artifactKind ?? ''})\n\n\`${node.path ?? ''}\`\n\n$(${look.icon}) ${look.label}`,
      );
      return text;
    }
    default:
      return node.label;
  }
}

function accessibleLabel(node: ProvenanceNode): string {
  if (node.kind === 'artifact') {
    return `${node.label}, ${FRESHNESS_LOOK[node.freshness ?? 'fresh'].label}, ${node.artifactKind ?? ''}, ${node.path ?? ''}`;
  }
  return node.description ? `${node.label}, ${node.description}` : node.label;
}

function escape(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, '\\$&');
}
