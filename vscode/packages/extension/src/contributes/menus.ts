import { COMMANDS } from './commands';

export interface MenuItem {
  readonly command?: string;
  readonly submenu?: string;
  readonly when?: string;
  readonly group?: string;
}

export interface SubmenuSpec {
  readonly id: string;
  readonly label: string;
}

/** Views in the Acadus container, in order. Also read by `views.ts`. */
export const VIEW_IDS = [
  'acadus.overview',
  'acadus.provenance',
  'acadus.issues',
  'acadus.runs',
  'acadus.experiments',
  'acadus.zotero',
] as const;

export const SUBMENUS: readonly SubmenuSpec[] = [
  { id: 'acadus.menu', label: 'Acadus' },
  { id: 'acadus.knowledgeBaseMenu', label: 'Literature Knowledge Base' },
  { id: 'acadus.implementationMenu', label: 'Implementation' },
  { id: 'acadus.manuscriptFolderMenu', label: 'Acadus' },
];

const HAS_DIR = 'acadus.hasAcadusDir';
const LATEX = 'editorLangId == latex';
const PLAN_FILE =
  'resourcePath =~ /[\\\\/]\\.acadus[\\\\/](plans[\\\\/][^\\\\/]+\\.md|implementations[\\\\/][^\\\\/]+\\.json|experiments[\\\\/][^\\\\/]+\\.yaml)$/';

/** The Command Palette entries: every command with its `when` clause, `false` where it needs an argument. */
function commandPalette(): MenuItem[] {
  return COMMANDS.flatMap((spec): MenuItem[] => {
    if (spec.palette === undefined) return [];
    return [{ command: spec.id, when: spec.palette === false ? 'false' : spec.palette }];
  });
}

/**
 * The `Acadus` menu of the overview (decision: extensions cannot add to the Tools menu, so the menu is a
 * submenu of the overview's `...` menu, in the sections of the Kotlin `Acadus.Actions` group).
 */
const ACADUS_MENU: MenuItem[] = [
  { command: 'acadus.initializeProject', group: '1_project@1' },
  { command: 'acadus.migrateTemplate', group: '1_project@2', when: HAS_DIR },
  { command: 'acadus.reindexProject', group: '1_project@3', when: 'acadus.hasManifest' },
  { command: 'acadus.regenerateAllStale', group: '2_results@1', when: 'acadus.hasManifest' },
  { command: 'acadus.regenerateElement', group: '2_results@2', when: 'acadus.caretOnBinding' },
  { command: 'acadus.propagateFromOutputs', group: '2_results@3', when: 'acadus.hasManifest' },
  { command: 'acadus.registerProducer', group: '2_results@4', when: HAS_DIR },
  { command: 'acadus.compile', group: '3_manuscript@1', when: 'acadus.hasManifest' },
  { command: 'acadus.bindFigure', group: '3_manuscript@2', when: 'acadus.caretOnIncludegraphics' },
  {
    command: 'acadus.checkCitations',
    group: '3_manuscript@3',
    when: 'acadus.hasManifest && acadus.arsConfigured',
  },
  { command: 'acadus.searchZoteroLibrary', group: '4_literature@1', when: 'acadus.hasManifest' },
  { submenu: 'acadus.knowledgeBaseMenu', group: '4_literature@2' },
  { command: 'acadus.trajectory.show', group: '5_ideas@1', when: HAS_DIR },
  { submenu: 'acadus.implementationMenu', group: '5_ideas@2', when: HAS_DIR },
  { command: 'acadus.connectOverleaf', group: '6_overleaf@1', when: HAS_DIR },
  { command: 'acadus.pullFromOverleaf', group: '6_overleaf@2', when: 'acadus.overleafConnected' },
  { command: 'acadus.pushToOverleaf', group: '6_overleaf@3', when: 'acadus.overleafConnected' },
  { command: 'acadus.openSkillRegistry', group: '7_agents@1', when: HAS_DIR },
  { command: 'acadus.openSettings', group: '8_settings@1' },
  { command: 'acadus.openDocs', group: '8_settings@2' },
  { command: 'acadus.about', group: '8_settings@3' },
];

const KNOWLEDGE_BASE_MENU: MenuItem[] = [
  { command: 'acadus.knowledgeBase.open', group: '1_kb@1' },
  { command: 'acadus.knowledgeBase.setUp', group: '1_kb@2' },
  { command: 'acadus.knowledgeBase.openHosted', group: '1_kb@3', when: 'acadus.kbHasHosted' },
  {
    command: 'acadus.knowledgeBase.sync',
    group: '1_kb@4',
    when: 'acadus.kbPresent && !acadus.kbIsServer',
  },
  { command: 'acadus.knowledgeBase.pull', group: '1_kb@5', when: 'acadus.kbHasUpstreams' },
  { command: 'acadus.knowledgeBase.connectAgents', group: '1_kb@6', when: 'acadus.kbPresent' },
];

const IMPLEMENTATION_MENU: MenuItem[] = [
  { command: 'acadus.implementation.planFromIdea', group: '1_implementation@1', when: HAS_DIR },
  { command: 'acadus.implementation.approvePlan', group: '1_implementation@2', when: HAS_DIR },
  { command: 'acadus.implementation.implementPlan', group: '1_implementation@3', when: HAS_DIR },
  { command: 'acadus.implementation.review', group: '1_implementation@4', when: HAS_DIR },
  { command: 'acadus.implementation.markImplemented', group: '1_implementation@5', when: HAS_DIR },
];

const MANUSCRIPT_FOLDER_MENU: MenuItem[] = [
  { command: 'acadus.connectOverleaf', group: '1_overleaf@1' },
  { command: 'acadus.pullFromOverleaf', group: '1_overleaf@2', when: 'acadus.overleafConnected' },
  { command: 'acadus.pushToOverleaf', group: '1_overleaf@3', when: 'acadus.overleafConnected' },
  { command: 'acadus.regenerateAllStale', group: '2_results@1' },
  { command: 'acadus.checkCitations', group: '2_results@2', when: 'acadus.arsConfigured' },
];

function viewTitle(): MenuItem[] {
  const help = VIEW_IDS.map((view, index): MenuItem => ({
    command: 'acadus.openDocsForView',
    when: `view == ${view}`,
    group: `navigation@${90 + index}`,
  }));
  return [
    {
      command: 'acadus.regenerateAllStale',
      when: 'view == acadus.overview',
      group: 'navigation@1',
    },
    { submenu: 'acadus.menu', when: 'view == acadus.overview', group: '9_acadus' },
    { command: 'acadus.reindexProject', when: 'view == acadus.provenance', group: '9_acadus@1' },
    {
      command: 'acadus.experiments.refresh',
      when: 'view == acadus.experiments',
      group: 'navigation@1',
    },
    { command: 'acadus.zotero.refresh', when: 'view == acadus.zotero', group: 'navigation@1' },
    ...help,
  ];
}

function viewItemContext(): MenuItem[] {
  const producerOrArtifact = '/^(producer|artifact)/';
  return [
    {
      command: 'acadus.explainFreshness',
      when: `view == acadus.provenance && viewItem =~ ${producerOrArtifact}`,
      group: '1_freshness@1',
    },
    { command: 'acadus.explainFreshness', when: 'view == acadus.issues', group: '1_freshness@1' },
    {
      command: 'acadus.regenerateOnTarget',
      when: `view == acadus.provenance && viewItem =~ ${producerOrArtifact} && acadus.runnerIsExp`,
      group: '2_run@1',
    },
    {
      command: 'acadus.checkTarget',
      when: `view == acadus.provenance && viewItem =~ ${producerOrArtifact} && acadus.runnerIsExp`,
      group: '2_run@2',
    },
    {
      command: 'acadus.propagateFromOutputs',
      when: `view == acadus.provenance && viewItem =~ ${producerOrArtifact}`,
      group: '2_run@3',
    },
    { command: 'acadus.propagateFromOutputs', when: 'view == acadus.issues', group: '2_run@3' },
    { command: 'acadus.goToManuscript', when: 'view == acadus.issues', group: '3_navigate@1' },
    { command: 'acadus.openRunLogs', when: 'view == acadus.runs', group: 'inline@1' },
    {
      command: 'acadus.cancelRun',
      when: 'view == acadus.runs && viewItem == run.active.exp',
      group: '1_run@1',
    },
    {
      command: 'acadus.refreshRun',
      when: 'view == acadus.runs && viewItem =~ /^run\\.(active\\.)?exp/',
      group: '1_run@2',
    },
    { command: 'acadus.exportRun', when: 'view == acadus.runs', group: '2_export@1' },
    { command: 'acadus.experiments.run', when: 'view == acadus.experiments', group: 'inline@1' },
    {
      command: 'acadus.experiments.cancel',
      when: 'view == acadus.experiments && viewItem == experiment.running',
      group: '1_run@2',
    },
    {
      command: 'acadus.experiments.aggregate',
      when: 'view == acadus.experiments',
      group: '1_run@3',
    },
    {
      command: 'acadus.experiments.openFile',
      when: 'view == acadus.experiments',
      group: '3_open@1',
    },
    {
      command: 'acadus.experiments.openLogs',
      when: 'view == acadus.experiments',
      group: '3_open@2',
    },
    {
      command: 'acadus.trajectory.show',
      when: 'view == acadus.experiments && viewItem == experiment.withIdea',
      group: '4_ideas@1',
    },
    {
      command: 'acadus.zotero.addToBibliography',
      when: 'view == acadus.zotero',
      group: 'inline@1',
    },
    {
      command: 'acadus.zotero.removeFromBibliography',
      when: 'view == acadus.zotero',
      group: '1_bib@2',
    },
    { command: 'acadus.zotero.openInZotero', when: 'view == acadus.zotero', group: '2_open@1' },
    { command: 'acadus.zotero.openDoi', when: 'view == acadus.zotero', group: '2_open@2' },
  ];
}

/** Every menu contribution, keyed by the menu id used in `contributes.menus`. */
export const MENUS: Readonly<Record<string, readonly MenuItem[]>> = {
  commandPalette: commandPalette(),
  'view/title': viewTitle(),
  'view/item/context': viewItemContext(),
  'editor/context': [
    {
      command: 'acadus.regenerateElement',
      when: `${LATEX} && acadus.caretOnBinding`,
      group: 'acadus@0',
    },
    {
      command: 'acadus.bindFigure',
      when: `${LATEX} && acadus.caretOnIncludegraphics`,
      group: 'acadus@1',
    },
    { command: 'acadus.toggleBold', when: LATEX, group: 'acadus@2' },
    { command: 'acadus.toggleItalic', when: LATEX, group: 'acadus@3' },
    { command: 'acadus.toggleUnderline', when: LATEX, group: 'acadus@4' },
    { command: 'acadus.toggleLink', when: LATEX, group: 'acadus@5' },
  ],
  'editor/title': [
    { command: 'acadus.openPdfPreview', when: LATEX, group: 'navigation@1' },
    { command: 'acadus.compile', when: `${LATEX} && acadus.hasManifest`, group: 'navigation@2' },
    {
      command: 'acadus.knowledgeBase.reload',
      when: 'activeWebviewPanelId == acadus.knowledgeBase',
      group: 'navigation@1',
    },
    {
      command: 'acadus.knowledgeBase.openInBrowser',
      when: 'activeWebviewPanelId == acadus.knowledgeBase',
      group: 'navigation@2',
    },
  ],
  'editor/title/context': [
    {
      command: 'acadus.trajectory.showForFile',
      when: `${HAS_DIR} && ${PLAN_FILE}`,
      group: 'acadus@1',
    },
  ],
  'explorer/context': [
    {
      command: 'acadus.registerProducer',
      when: `resourceExtname == .py && ${HAS_DIR}`,
      group: 'acadus@1',
    },
    {
      command: 'acadus.knowledgeBase.add',
      when: 'acadus.kbPresent && !acadus.kbIsServer && resourceExtname =~ /^\\.(pdf|bib)$/i',
      group: 'acadus@2',
    },
    {
      command: 'acadus.trajectory.showForFile',
      when: `${HAS_DIR} && ${PLAN_FILE}`,
      group: 'acadus@3',
    },
    {
      submenu: 'acadus.manuscriptFolderMenu',
      when: 'explorerResourceIsFolder && resourcePath in acadus.manuscriptRootPaths',
      group: 'acadus@4',
    },
  ],
  'acadus.menu': ACADUS_MENU,
  'acadus.knowledgeBaseMenu': KNOWLEDGE_BASE_MENU,
  'acadus.implementationMenu': IMPLEMENTATION_MENU,
  'acadus.manuscriptFolderMenu': MANUSCRIPT_FOLDER_MENU,
};
