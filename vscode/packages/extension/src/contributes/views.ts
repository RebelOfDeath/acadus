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
 * The views of the Acadus container (parity item ACT-45). The Overview shows in every window: it asks what the
 * person wants to do and lists what Acadus offers, with or without a project. The others appear once the folder
 * has `.acadus/manifest.yaml`. Opening the Overview activates the extension (`onView`, which VS Code adds by
 * itself), so the declared activation event stays limited to the manifest.
 */
export const VIEWS: readonly ViewSpec[] = [
  {
    id: 'acadus.overview',
    name: 'Overview',
    type: 'webview',
    initialSize: 2,
    note: 'What Acadus can do here; the state of the project once there is one',
  },
  {
    id: 'acadus.provenance',
    name: 'Provenance',
    when: 'acadus.hasManifest',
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
