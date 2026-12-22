import type { VIEW_IDS } from './menus';

export const VIEW_CONTAINER_ID = 'acadus';

export interface ViewSpec {
  readonly id: (typeof VIEW_IDS)[number];
  readonly name: string;
  /** `webview` views are filled by `registerWebviewViewProvider`; the others are tree views. */
  readonly type?: 'webview';
  /** Hidden until the folder has a manifest. */
  readonly when?: string;
  readonly contextualTitle?: string;
  /**
   * `collapsed` starts the view folded in a new workspace, so the views that are open by default each get
   * enough height in a sidebar of ordinary size. VS Code remembers what the user opens or folds afterwards.
   */
  readonly visibility?: 'collapsed';
  /** The share of the sidebar's height the view starts with, relative to the other open views. */
  readonly initialSize?: number;
  /** Ideas for the owner: what the view is. */
  readonly note: string;
}

/**
 * The views of the Acadus container (parity item ACT-45). Workstream E4 fills them. Provenance is a tree view
 * and the only one that shows without a manifest: it carries the welcome content of decision L6. The others
 * appear once the folder has `.acadus/manifest.yaml`.
 */
export const VIEWS: readonly ViewSpec[] = [
  {
    id: 'acadus.overview',
    name: 'Overview',
    type: 'webview',
    when: 'acadus.hasManifest',
    initialSize: 2,
    note: 'Status, Get Started, quick actions',
  },
  {
    id: 'acadus.provenance',
    name: 'Provenance',
    initialSize: 3,
    note: 'Producers, inputs, artifacts and bindings as a tree',
  },
  {
    id: 'acadus.issues',
    name: 'Issues',
    when: 'acadus.hasManifest',
    initialSize: 2,
    note: 'Stale and broken items',
  },
  {
    id: 'acadus.runs',
    name: 'Runs',
    type: 'webview',
    when: 'acadus.hasManifest',
    visibility: 'collapsed',
    note: 'Run records and logs',
  },
  {
    id: 'acadus.experiments',
    name: 'Experiments',
    type: 'webview',
    when: 'acadus.hasManifest',
    visibility: 'collapsed',
    note: 'acadus-exp experiments',
  },
  {
    id: 'acadus.zotero',
    name: 'Zotero',
    type: 'webview',
    when: 'acadus.hasManifest',
    visibility: 'collapsed',
    note: 'Zotero library and bibliography',
  },
];

export interface WelcomeSpec {
  readonly view: string;
  readonly contents: string;
  readonly when: string;
}

const WALKTHROUGH_LINK = `command:workbench.action.openWalkthrough?${encodeURIComponent(
  JSON.stringify('acadus.acadus#acadus.getStarted'),
)}`;

/**
 * Welcome content of decision L6: the container is always contributed, and with no manifest it offers
 * Initialize and the walkthrough. Activation stays limited to `workspaceContains:.acadus/manifest.yaml` and
 * commands, so these entries are static contributions that need no running extension.
 */
export const VIEWS_WELCOME: readonly WelcomeSpec[] = [
  {
    view: 'acadus.provenance',
    when: 'workspaceFolderCount == 0',
    contents:
      'Open a folder to use Acadus. It keeps a LaTeX manuscript in step with the code that produced its results.\n[Open Folder](command:workbench.action.files.openFolder)',
  },
  {
    view: 'acadus.provenance',
    when: 'workspaceFolderCount > 0 && !acadus.hasManifest',
    // One button (a link alone on its line); the other links sit in a sentence, so the view has one
    // primary action.
    contents:
      'Acadus keeps a LaTeX manuscript in step with the code that produced its results. This folder has no Acadus project yet.\n[Initialize Research Project](command:acadus.initializeProject)\nNew to Acadus? Follow the [walkthrough](' +
      WALKTHROUGH_LINK +
      ') or [read the documentation](command:acadus.openDocs). If you used Acadus in PyCharm, [import its settings](command:acadus.importPyCharmSettings).\nOnly want a knowledge base of your papers? It needs no Acadus project: [set one up or open it](command:acadus.knowledgeBase.setUp).',
  },
];
