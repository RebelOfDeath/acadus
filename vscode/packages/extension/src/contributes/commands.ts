/**
 * Every command of the extension, as data. `package.json` is generated from this list (see `generate.ts`),
 * and the shell registers one handler per id that routes to the command registry. A workstream that adds a
 * handler never edits this list or `package.json`; it adds a handler source in `commands/handlers/`.
 *
 * `act` names the checklist item in `tools/parity/actions.md`. Titles keep the Kotlin text, including the
 * trailing ellipsis. The category is always `Acadus`, so the palette shows `Acadus: <title>`.
 */
export interface CommandSpec {
  readonly id: string;
  readonly title: string;
  /** A codicon for buttons in view titles and editor titles, written `$(name)`. */
  readonly icon?: string;
  /**
   * When the command shows in the Command Palette: a `when` clause, `false` for commands that need an
   * argument (they are called from views, menus and notifications), or omitted for always.
   */
  readonly palette?: string | false;
  /** Checklist item or source of the command, for the reader. */
  readonly act: string;
}

/** For commands that only work with the acadus-exp runner. */
const HAS_EXP_RUNNER = 'acadus.hasManifest && acadus.runnerIsExp';
const HAS_MANIFEST = 'acadus.hasManifest';
const HAS_FOLDER = 'workspaceFolderCount > 0';
const HAS_DIR = 'acadus.hasAcadusDir';

/** The views with a help button in their title. */
const HELP_VIEWS = ['overview', 'provenance', 'issues', 'runs', 'experiments', 'zotero'] as const;

/** The command of the help button of a view: `acadus.openDocsForView.runs` for `acadus.runs`. */
export function helpCommandOf(viewId: string): string {
  return `acadus.openDocsForView.${viewId.replace(/^acadus\./, '')}`;
}

export const COMMANDS: readonly CommandSpec[] = [
  // Comments on the manuscript
  {
    id: 'acadus.comments.add',
    title: 'Comment on Selection',
    icon: '$(comment)',
    palette: `editorLangId == latex && ${HAS_MANIFEST}`,
    act: 'docs/agents/manuscript/comments.md',
  },
  {
    id: 'acadus.comments.show',
    title: 'Show Comment Threads',
    palette: HAS_MANIFEST,
    act: 'docs/agents/manuscript/comments.md',
  },
  {
    id: 'acadus.comments.create',
    title: 'Comment',
    palette: false,
    act: 'docs/agents/manuscript/comments.md',
  },
  {
    id: 'acadus.comments.reply',
    title: 'Reply',
    palette: false,
    act: 'docs/agents/manuscript/comments.md',
  },
  {
    id: 'acadus.comments.resolve',
    title: 'Resolve Thread',
    icon: '$(check)',
    palette: false,
    act: 'docs/agents/manuscript/comments.md',
  },
  {
    id: 'acadus.comments.reopen',
    title: 'Reopen Thread',
    icon: '$(debug-restart)',
    palette: false,
    act: 'docs/agents/manuscript/comments.md',
  },
  {
    id: 'acadus.comments.edit',
    title: 'Edit Comment',
    icon: '$(edit)',
    palette: false,
    act: 'docs/agents/manuscript/comments.md',
  },
  {
    id: 'acadus.comments.save',
    title: 'Save Comment',
    palette: false,
    act: 'docs/agents/manuscript/comments.md',
  },
  {
    id: 'acadus.comments.cancel',
    title: 'Cancel Editing',
    palette: false,
    act: 'docs/agents/manuscript/comments.md',
  },
  {
    id: 'acadus.comments.delete',
    title: 'Delete Comment',
    icon: '$(trash)',
    palette: false,
    act: 'docs/agents/manuscript/comments.md',
  },
  // Project
  {
    id: 'acadus.initializeProject',
    title: 'Initialize Research Project…',
    palette: 'workspaceFolderCount > 0',
    act: 'ACT-01',
  },
  {
    id: 'acadus.migrateTemplate',
    title: 'Change Paper Template…',
    palette: HAS_DIR,
    act: 'ACT-02',
  },
  {
    id: 'acadus.reindexProject',
    title: 'Reindex Provenance Graph',
    palette: HAS_MANIFEST,
    act: 'ACT-03',
  },
  {
    id: 'acadus.importPyCharmSettings',
    title: 'Import Settings from PyCharm…',
    palette: 'workspaceFolderCount > 0',
    act: 'L2',
  },
  // Results
  {
    id: 'acadus.regenerateAllStale',
    title: 'Regenerate All Stale Artifacts',
    icon: '$(play)',
    palette: HAS_MANIFEST,
    act: 'ACT-04',
  },
  {
    id: 'acadus.regenerateElement',
    title: 'Regenerate and Propagate',
    palette: 'editorLangId == latex && acadus.caretOnBinding',
    act: 'ACT-05',
  },
  {
    id: 'acadus.propagateFromOutputs',
    title: 'Propagate from Current Outputs',
    palette: HAS_MANIFEST,
    act: 'ACT-06',
  },
  { id: 'acadus.registerProducer', title: 'Register as Producer', palette: HAS_DIR, act: 'ACT-07' },
  {
    id: 'acadus.declareArtifact',
    title: 'Declare as Artifact',
    palette: 'editorLangId == python',
    act: 'ACT-42',
  },
  {
    id: 'acadus.updateToLatestResult',
    title: 'Update to the Latest Result',
    palette: false,
    act: 'ACT-44',
  },
  {
    id: 'acadus.explainFreshness',
    title: 'Explain Freshness…',
    palette: HAS_MANIFEST,
    act: 'ACT-50',
  },
  {
    id: 'acadus.regenerateOnTarget',
    title: 'Regenerate on Target…',
    palette: `${HAS_MANIFEST} && acadus.runnerIsExp`,
    act: 'ACT-51',
  },
  {
    id: 'acadus.checkTarget',
    title: 'Check Target…',
    palette: `${HAS_MANIFEST} && acadus.runnerIsExp`,
    act: 'ACT-52',
  },
  { id: 'acadus.goToManuscript', title: 'Go to Manuscript', palette: false, act: 'ACT-54' },
  { id: 'acadus.openRunLogs', title: 'Open Run Logs', palette: false, act: 'ACT-55' },
  { id: 'acadus.cancelRun', title: 'Cancel Run', palette: false, act: 'ACT-56' },
  { id: 'acadus.refreshRun', title: 'Refresh Run Status', palette: false, act: 'ACT-57' },
  {
    id: 'acadus.exportRun',
    title: 'Export Run for acadus-kb',
    palette: HAS_MANIFEST,
    act: 'ACT-58',
  },
  // Manuscript
  {
    id: 'acadus.bindFigure',
    title: 'Bind as Figure',
    palette: 'editorLangId == latex && acadus.caretOnIncludegraphics',
    act: 'ACT-08',
  },
  {
    id: 'acadus.checkText',
    title: 'Check Text',
    icon: '$(checklist)',
    palette: HAS_MANIFEST,
    act: 'docs/agents/manuscript/text-rules.md',
  },
  {
    id: 'acadus.suggestWording',
    title: 'Suggest Wording for Broken Claims',
    palette: HAS_MANIFEST,
    act: 'docs/agents/manuscript/text-rules.md',
  },
  {
    id: 'acadus.reviewRules',
    title: 'Review Text Rules',
    palette: HAS_MANIFEST,
    act: 'docs/agents/manuscript/text-rules.md',
  },
  {
    id: 'acadus.toggleBold',
    title: 'Toggle Bold',
    palette: 'editorLangId == latex',
    act: 'ACT-32',
  },
  {
    id: 'acadus.toggleItalic',
    title: 'Toggle Italic',
    palette: 'editorLangId == latex',
    act: 'ACT-33',
  },
  {
    id: 'acadus.toggleUnderline',
    title: 'Toggle Underline',
    palette: 'editorLangId == latex',
    act: 'ACT-34',
  },
  {
    id: 'acadus.toggleLink',
    title: 'Toggle Link',
    palette: 'editorLangId == latex',
    act: 'ACT-35',
  },
  {
    id: 'acadus.compile',
    title: 'Compile Manuscript',
    icon: '$(play-circle)',
    palette: HAS_FOLDER,
    act: 'ACT-82',
  },
  {
    id: 'acadus.openPdfPreview',
    title: 'Open PDF Preview',
    icon: '$(open-preview)',
    palette: 'editorLangId == latex',
    act: 'ACT-81',
  },
  {
    id: 'acadus.syncTexForward',
    title: 'SyncTeX Forward Search',
    palette: 'editorLangId == latex',
    act: 'ACT-83',
  },
  // Literature
  {
    id: 'acadus.checkCitations',
    title: 'Check Citations',
    palette: HAS_FOLDER,
    act: 'ACT-09',
  },
  {
    id: 'acadus.checkBeforeSubmission',
    title: 'Check Before Submission',
    palette: HAS_MANIFEST,
    act: 'ACT-116',
  },
  {
    id: 'acadus.searchZoteroLibrary',
    title: 'Zotero Library…',
    palette: HAS_FOLDER,
    act: 'ACT-10',
  },
  {
    id: 'acadus.zotero.refresh',
    title: 'Zotero: Refresh',
    icon: '$(refresh)',
    palette: false,
    act: 'ACT-73',
  },
  {
    id: 'acadus.zotero.addToBibliography',
    title: 'Zotero: Add to Bibliography',
    icon: '$(add)',
    palette: false,
    act: 'ACT-70',
  },
  {
    id: 'acadus.zotero.addAllInCollection',
    title: 'Zotero: Add All in Collection',
    palette: false,
    act: 'ACT-71',
  },
  {
    id: 'acadus.zotero.openInZotero',
    title: 'Zotero: Open in Zotero',
    palette: false,
    act: 'ACT-72',
  },
  { id: 'acadus.zotero.openDoi', title: 'Zotero: Open DOI', palette: false, act: 'ACT-72' },
  {
    id: 'acadus.zotero.removeFromBibliography',
    title: 'Zotero: Remove from Bibliography',
    palette: false,
    act: 'ACT-74',
  },
  {
    id: 'acadus.zotero.resolveConflicts',
    title: 'Zotero: Resolve Conflicts…',
    palette: `${HAS_MANIFEST} && acadus.bibConflicts`,
    act: 'ACT-75',
  },
  {
    id: 'acadus.zotero.testConnection',
    title: 'Test Zotero Connection',
    palette: HAS_FOLDER,
    act: 'ACT-107',
  },
  { id: 'acadus.knowledgeBase.open', title: 'Open Knowledge Base', act: 'ACT-11' },
  { id: 'acadus.knowledgeBase.setUp', title: 'Set Up Literature Knowledge Base…', act: 'ACT-12' },
  {
    id: 'acadus.knowledgeBase.openHosted',
    title: 'Open Subscribed Knowledge Base…',
    palette: 'acadus.kbHasHosted',
    act: 'ACT-13',
  },
  {
    id: 'acadus.knowledgeBase.sync',
    title: 'Sync Knowledge Base',
    palette: 'acadus.kbPresent && !acadus.kbIsServer',
    act: 'ACT-14',
  },
  {
    id: 'acadus.knowledgeBase.pull',
    title: 'Pull Subscribed Knowledge Bases',
    palette: 'acadus.kbHasUpstreams',
    act: 'ACT-15',
  },
  {
    id: 'acadus.knowledgeBase.connectAgents',
    title: 'Connect Agents to Knowledge Base',
    palette: 'acadus.kbPresent',
    act: 'ACT-16',
  },
  { id: 'acadus.knowledgeBase.add', title: 'Add to Knowledge Base', palette: false, act: 'ACT-17' },
  {
    id: 'acadus.knowledgeBase.reload',
    title: 'Reload Knowledge Base',
    icon: '$(refresh)',
    palette: 'acadus.kbPresent',
    act: 'ACT-80',
  },
  {
    id: 'acadus.knowledgeBase.openInBrowser',
    title: 'Open Knowledge Base in Browser',
    icon: '$(link-external)',
    palette: 'acadus.kbPresent',
    act: 'ACT-80',
  },
  { id: 'acadus.knowledgeBase.signIn', title: 'Sign In to Knowledge Base Server…', act: 'ACT-108' },
  {
    id: 'acadus.knowledgeBase.signOut',
    title: 'Sign Out of Knowledge Base Server…',
    act: 'ACT-108',
  },
  {
    id: 'acadus.knowledgeBase.manageSubscriptions',
    title: 'Update Knowledge Base Subscriptions…',
    act: 'ACT-108',
  },
  // Ideas, experiments, implementation
  { id: 'acadus.trajectory.show', title: 'Idea Trajectory…', palette: HAS_DIR, act: 'ACT-18' },
  { id: 'acadus.trajectory.showForFile', title: 'Idea Trajectory', palette: false, act: 'ACT-19' },
  {
    id: 'acadus.trajectory.openTarget',
    title: 'Trajectory: Open Target',
    palette: false,
    act: 'ACT-77',
  },
  { id: 'acadus.trajectory.reload', title: 'Trajectory: Reload', palette: false, act: 'ACT-78' },
  {
    id: 'acadus.experiments.refresh',
    title: 'Experiments: Refresh',
    icon: '$(refresh)',
    palette: HAS_EXP_RUNNER,
    act: 'ACT-59',
  },
  {
    id: 'acadus.experiments.run',
    title: 'Experiments: Run',
    icon: '$(play)',
    palette: HAS_EXP_RUNNER,
    act: 'ACT-60',
  },
  {
    id: 'acadus.experiments.cancel',
    title: 'Experiments: Cancel',
    icon: '$(debug-stop)',
    palette: HAS_EXP_RUNNER,
    act: 'ACT-61',
  },
  {
    id: 'acadus.experiments.aggregate',
    title: 'Experiments: Aggregate',
    icon: '$(symbol-structure)',
    palette: HAS_EXP_RUNNER,
    act: 'ACT-62',
  },
  {
    id: 'acadus.experiments.openFile',
    title: 'Experiments: Open Experiment File',
    icon: '$(go-to-file)',
    palette: HAS_MANIFEST,
    act: 'ACT-63',
  },
  {
    id: 'acadus.experiments.reveal',
    title: 'Experiments: Show in View',
    palette: false,
    act: 'ACT-77',
  },
  {
    id: 'acadus.experiments.openLogs',
    title: 'Experiments: Open Logs',
    palette: HAS_EXP_RUNNER,
    act: 'ACT-64',
  },
  {
    id: 'acadus.experiments.promote',
    title: 'Experiments: Promote to Manuscript',
    palette: HAS_EXP_RUNNER,
    act: 'ACT-65',
  },
  {
    id: 'acadus.experiments.recordResult',
    title: 'Experiments: Record Result',
    palette: HAS_MANIFEST,
    act: 'ACT-66',
  },
  {
    id: 'acadus.implementation.planFromIdea',
    title: 'Plan from Idea…',
    palette: HAS_DIR,
    act: 'ACT-20',
  },
  {
    id: 'acadus.implementation.approvePlan',
    title: 'Approve Plan…',
    palette: HAS_DIR,
    act: 'ACT-21',
  },
  {
    id: 'acadus.implementation.implementPlan',
    title: 'Implement Plan…',
    palette: HAS_DIR,
    act: 'ACT-22',
  },
  {
    id: 'acadus.implementation.review',
    title: 'Review Implementation…',
    palette: HAS_DIR,
    act: 'ACT-23',
  },
  {
    id: 'acadus.implementation.markImplemented',
    title: 'Mark Plan Implemented…',
    palette: HAS_DIR,
    act: 'ACT-24',
  },
  // Overleaf
  {
    id: 'acadus.connectOverleaf',
    title: 'Connect to Overleaf…',
    palette: HAS_FOLDER,
    act: 'ACT-25',
  },
  {
    id: 'acadus.pullFromOverleaf',
    title: 'Pull from Overleaf',
    palette: 'acadus.overleafConnected',
    act: 'ACT-26',
  },
  {
    id: 'acadus.pushToOverleaf',
    title: 'Push to Overleaf',
    palette: 'acadus.overleafConnected',
    act: 'ACT-27',
  },
  // Agents, runner, settings and help
  {
    id: 'acadus.openSkillRegistry',
    title: 'Open Skill Registry…',
    palette: HAS_FOLDER,
    act: 'ACT-28',
  },
  { id: 'acadus.agents.checkEngine', title: 'Check Agent Engine…', act: 'ACT-109' },
  { id: 'acadus.rewrite.testConnection', title: 'Test AI Rewrite Connection', act: 'ACT-110' },
  { id: 'acadus.setApiKey', title: 'Set AI Rewrite API Key…', act: 'RWR-16' },
  { id: 'acadus.latex.validateToolchain', title: 'Validate LaTeX Toolchain', act: 'ACT-111' },
  { id: 'acadus.latex.installToolchain', title: 'Install LaTeX Toolchain…', act: 'ACT-111' },
  { id: 'acadus.detectAcadusExp', title: 'Detect acadus-exp', act: 'ACT-112' },
  { id: 'acadus.installAcadusExp', title: 'Install acadus-exp', act: 'ACT-87' },
  {
    id: 'acadus.useBuiltInRunner',
    title: 'Use the Built-in Runner',
    palette: HAS_EXP_RUNNER,
    act: 'ACT-87',
  },
  { id: 'acadus.mcp.connectAgents', title: 'Connect Agents', palette: HAS_FOLDER, act: 'L16' },
  { id: 'acadus.mcp.rotateToken', title: 'Rotate MCP Token', palette: HAS_FOLDER, act: 'L16' },
  { id: 'acadus.openSettings', title: 'Open Acadus Settings…', act: 'ACT-29' },
  { id: 'acadus.openDocs', title: 'Open Acadus Documentation', act: 'ACT-30' },
  {
    id: 'acadus.openDocsForView',
    title: 'Open Documentation for This View',
    icon: '$(question)',
    palette: false,
    act: 'ACT-46',
  },
  // A title button cannot pass its view to a command, so each view has its own help command (parity item ACT-46).
  ...HELP_VIEWS.map((view) => ({
    id: helpCommandOf(`acadus.${view}`),
    title: 'Open Documentation for This View',
    icon: '$(question)',
    palette: false as const,
    act: 'ACT-46',
  })),
  { id: 'acadus.about', title: 'About Acadus…', act: 'ACT-31' },
  { id: 'acadus.showLog', title: 'Show Log', act: 'XC-64' },
  { id: 'acadus.getStarted', title: 'Get Started', act: 'ACT-48' },
  // Views
  { id: 'acadus.overview', title: 'Show Overview', act: 'ACT-47' },
  { id: 'acadus.provenance', title: 'Show Provenance', palette: HAS_MANIFEST, act: 'ACT-49' },
  { id: 'acadus.issues', title: 'Show Issues', palette: HAS_MANIFEST, act: 'ACT-54' },
  { id: 'acadus.runs', title: 'Show Runs', palette: HAS_MANIFEST, act: 'ACT-55' },
  { id: 'acadus.experiments', title: 'Show Experiments', palette: HAS_MANIFEST, act: 'ACT-68' },
  { id: 'acadus.zotero', title: 'Show Zotero', palette: HAS_MANIFEST, act: 'ACT-69' },
];

export const COMMAND_IDS: ReadonlySet<string> = new Set(COMMANDS.map((c) => c.id));

export function commandTitle(id: string): string {
  const spec = COMMANDS.find((c) => c.id === id);
  return spec ? `Acadus: ${spec.title}` : id;
}
