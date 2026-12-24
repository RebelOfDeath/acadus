// The command handlers of the forms and the review: they connect the forms to the services of the core areas
// (scaffolder, manifest writes, Overleaf, Zotero, skills, template migration) and to the plugin's messages.
import * as vscode from 'vscode';
import {
  BibSyncServiceKey,
  detectScriptArtifacts,
  explainFreshness as buildFreshnessReport,
  ManifestWriteServiceKey,
  paperTemplateFromId,
  PERSONAL_ZOTERO_LIBRARY,
  ProjectScaffolderKey,
  ProvenanceGraphServiceKey,
  PythonArtifactHeuristicsKey,
  SetupServiceKey,
  SkillRegistryServiceKey,
  TemplateMigrationService,
  TemplateMigrationServiceKey,
  TexFilesKey,
  ZoteroAdapterKey,
  initializeNotificationText,
  initializeSummaryText,
  scriptLanguageOf,
  skillFromId,
  type AcadusWorkspace,
  type ManifestWriteService,
  type ZoteroCollection,
  type ZoteroItem,
  type ZoteroLibrary,
} from '@acadus/core';
import type { SkillView, TemplateInfo } from '@acadus/webview-ui/forms';
import type { CommandHandler } from '../commands/CommandRegistry';
import { targetFolder, targetWorkspace } from '../commands/targets';
import type { AcadusShell } from '../shell/AcadusShell';
import { afterInitialize } from './afterInitialize';
import { freshnessView } from './freshness';
import { migrationSummary } from './migrationText';
import { declareArtifactFlow, registerProducerFlow } from './producerFlows';
import { formsOf } from './shellForms';
import { searchZotero } from './quickPicks';
import { collectionChoices, libraryChoices } from './zoteroScope';
import { chooseMigrationTarget } from './templateFlow';
import { DEFAULT_TEMPLATES } from './templates';
import type { SkillRegistryPort } from './ports';

type Handler = CommandHandler<AcadusShell>;

function templateViews(
  list: readonly { id: string; name: string; manuscriptFiles: readonly string[] }[],
): TemplateInfo[] {
  return list.map((template) => ({
    id: template.id,
    name: template.name,
    description: DEFAULT_TEMPLATES.find((t) => t.id === template.id)?.description ?? '',
    files: [...template.manuscriptFiles],
  }));
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ------------------------------------------------------------------------------------------ Initialize

async function initializeProject(shell: AcadusShell, argument?: unknown): Promise<void> {
  const folder = await targetFolder(shell, argument);
  if (!folder) return;
  const workspace = await shell.workspaces.ensure(folder);
  const scaffolder = workspace.get(ProjectScaffolderKey);
  const fs = workspace.platform.fs;
  const templates = templateViews(await scaffolder.listTemplates());
  workspace.tryGet(TexFilesKey)?.invalidate();
  const found = await workspace.get(SetupServiceKey).findManuscript();
  const values = await formsOf(shell).initialize({
    folderName: folder.name,
    ...(found ? { found } : {}),
    templates,
    preview: {
      entries: async (options) => {
        const result = await scaffolder.dryRun(options.manuscriptRoot, {
          createExampleProducer: options.createExampleProducer,
          initGitIfAbsent: options.initGit,
          appendRequirements: options.appendRequirements,
          gitignoreArtifacts: options.gitignoreArtifacts,
          paperTemplate: options.paperTemplate,
        });
        return [...result.created, ...result.skipped];
      },
      exists: async (relative) =>
        (await fs.stat(workspace.resolve(...relative.split('/')))) !== undefined,
    },
  });
  if (!values) return;
  const { prompts } = shell.platform;
  let report;
  try {
    report = await scaffolder.initializeProject({
      manuscriptRoot: values.manuscriptRoot,
      template: values.paperTemplate,
      createExampleProducer: values.createExampleProducer,
      initGitIfAbsent: values.initGit,
      appendRequirements: values.appendRequirements,
      gitignoreArtifacts: values.gitignoreArtifacts,
    });
  } catch (error) {
    await prompts.notify({
      level: 'error',
      message: 'Acadus: Project Not Initialized',
      detail: errorText(error),
    });
    return;
  }
  // Connect to Overleaf is its own command (the Overleaf handlers connect the folder).
  if (values.connectOverleaf)
    await vscode.commands.executeCommand('acadus.connectOverleaf', folder.uri);
  const result = { created: report.created, skipped: report.skipped };
  void prompts.notify({
    level: 'info',
    message: initializeNotificationText(result),
    detail: initializeSummaryText(result),
  });
  // Open the manuscript with the PDF preview beside it and get a PDF compiling right away (ACT-01).
  // The root document keeps its own name when the manuscript was here before.
  const document =
    found && found.root === report.manuscriptRoot
      ? found.document.split('/')
      : [
          ...report.manuscriptRoot.split('/').filter((part) => part !== '' && part !== '.'),
          'main.tex',
        ];
  const main = workspace.resolve(...document);
  await afterInitialize(
    {
      exists: async (file) => (await fs.stat(file)) !== undefined,
      show: async (file) => {
        await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false });
      },
      run: (command) => Promise.resolve(vscode.commands.executeCommand(command)),
    },
    main,
  );
}

// ----------------------------------------------------------------------------- Producers and artifacts

async function manifestFor(workspace: AcadusWorkspace): Promise<ManifestWriteService> {
  return workspace.get(ManifestWriteServiceKey);
}

function pythonFileOf(argument: unknown): vscode.Uri | undefined {
  const uri =
    argument instanceof vscode.Uri ? argument : vscode.window.activeTextEditor?.document.uri;
  return uri && uri.scheme === 'file' && uri.fsPath.endsWith('.py') ? uri : undefined;
}

/** A Python, R, Julia, MATLAB/Octave or Stata script: the argument, else the file in the active editor. */
function scriptFileOf(argument: unknown): vscode.Uri | undefined {
  const uri =
    argument instanceof vscode.Uri ? argument : vscode.window.activeTextEditor?.document.uri;
  if (!uri || uri.scheme !== 'file') return undefined;
  return uri.fsPath.endsWith('.py') || scriptLanguageOf(uri.fsPath) !== null ? uri : undefined;
}

/** The script to register: the argument, else the script in the active editor, else a file picker (PRV-17). */
async function chooseScript(argument: unknown): Promise<vscode.Uri | undefined> {
  const given = scriptFileOf(argument);
  if (given) return given;
  const picked = await vscode.window.showOpenDialog({
    canSelectMany: false,
    canSelectFiles: true,
    canSelectFolders: false,
    filters: { Scripts: ['py', 'R', 'r', 'jl', 'm', 'do'] },
    ...(vscode.workspace.workspaceFolders?.[0]
      ? { defaultUri: vscode.workspace.workspaceFolders[0].uri }
      : {}),
    openLabel: 'Register as Producer',
    title: 'Choose the script to register as a producer',
  });
  return picked?.[0];
}

async function registerProducer(shell: AcadusShell, argument?: unknown): Promise<void> {
  const uri = await chooseScript(argument);
  if (!uri) return;
  const workspace = await targetWorkspace(shell, uri);
  if (!workspace) return;
  const scriptPath = workspace.relativeOf(uri.fsPath) ?? uri.fsPath;
  const source = await workspace.platform.documents.readText(uri.fsPath);
  const language = scriptLanguageOf(uri.fsPath);
  const candidates =
    language === null
      ? await workspace.get(PythonArtifactHeuristicsKey).candidatesInFile(source)
      : detectScriptArtifacts(language, source);
  await registerProducerFlow({
    scriptPath,
    candidates: candidates.map((c) => ({ suggestedId: c.suggestedId, kind: c.kind, path: c.path })),
    form: (data) => formsOf(shell).registerProducer(data),
    manifest: await manifestFor(workspace),
    prompts: shell.platform.prompts,
  });
}

async function declareArtifact(shell: AcadusShell, ...args: readonly unknown[]): Promise<void> {
  const uri = pythonFileOf(args[0]);
  if (!uri) return;
  const workspace = await targetWorkspace(shell, uri);
  if (!workspace) return;
  const range = args[1] instanceof vscode.Range ? args[1] : undefined;
  const editor = vscode.window.visibleTextEditors.find(
    (e) => e.document.uri.toString() === uri.toString(),
  );
  const position = range?.start ?? editor?.selection.active ?? new vscode.Position(0, 0);
  const source = await workspace.platform.documents.readText(uri.fsPath);
  const candidate = await workspace
    .get(PythonArtifactHeuristicsKey)
    .candidateAt(source, { line: position.line, character: position.character });
  if (!candidate) {
    await shell.platform.prompts.notify({
      level: 'info',
      message: 'No artifact-producing call at this position.',
    });
    return;
  }
  await declareArtifactFlow({
    scriptPath: workspace.relativeOf(uri.fsPath) ?? uri.fsPath,
    candidate: { suggestedId: candidate.suggestedId, kind: candidate.kind, path: candidate.path },
    form: (data) => formsOf(shell).declareArtifact(data),
    manifest: await manifestFor(workspace),
    prompts: shell.platform.prompts,
    copyToClipboard: (text) => vscode.env.clipboard.writeText(text),
  });
}

// -------------------------------------------------------------------------------------- Explain Freshness

function producerIdOf(argument: unknown, workspace: AcadusWorkspace): string | undefined {
  if (typeof argument === 'string') return argument;
  if (typeof argument === 'object' && argument !== null) {
    const item = argument as { producerId?: unknown; artifactId?: unknown; id?: unknown };
    if (typeof item.producerId === 'string') return item.producerId;
    const artifact = typeof item.artifactId === 'string' ? item.artifactId : undefined;
    if (artifact) return workspace.get(ProvenanceGraphServiceKey).producerForArtifact(artifact)?.id;
    if (typeof item.id === 'string') return item.id;
  }
  return undefined;
}

async function explainFreshness(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(shell);
  if (!workspace) return;
  const graph = workspace.get(ProvenanceGraphServiceKey).graph();
  let producerId = producerIdOf(argument, workspace);
  if (producerId === undefined) {
    producerId = await shell.platform.prompts.pick(
      graph.producers.map((p) => ({ value: p.id, label: p.id, description: p.script })),
      { title: 'Explain Freshness', placeholder: 'Choose a producer' },
    );
    if (producerId === undefined) return;
  }
  const id = producerId;
  const report = await buildFreshnessReport(workspace, id);
  if (!report) {
    await shell.platform.prompts.notify({
      level: 'warning',
      message: `Producer '${id}' is not in the manifest.`,
    });
    return;
  }
  await formsOf(shell).explainFreshness({
    content: freshnessView(report),
    refresh: async () => {
      const next = await buildFreshnessReport(workspace, id);
      if (!next) throw new Error(`Producer '${id}' is not in the manifest.`);
      return freshnessView(next);
    },
    regenerate: () =>
      Promise.resolve(vscode.commands.executeCommand('acadus.regenerateElement', id)),
  });
}

// --------------------------------------------------------------------------------------- Skill registry

function skillViews(workspace: AcadusWorkspace): Promise<SkillView[]> {
  return workspace
    .get(SkillRegistryServiceKey)
    .listSkills()
    .then((statuses) =>
      statuses.map(({ skill, installed }) => ({
        id: skill.id,
        displayName: skill.displayName,
        summary: skill.summary,
        sourceName: skill.sourceName,
        sourceUrl: skill.sourceUrl,
        license: skill.license,
        installed,
      })),
    );
}

async function openSkillRegistry(shell: AcadusShell, argument?: unknown): Promise<void> {
  const tracked = shell.workspaces.list();
  const folder = vscode.workspace.workspaceFolders?.length
    ? await targetFolder(shell, argument)
    : undefined;
  const workspace = folder
    ? (tracked.find((w) => w.root === folder.uri.fsPath) ?? (await shell.workspaces.ensure(folder)))
    : undefined;
  let registry: SkillRegistryPort | undefined;
  if (workspace) {
    const service = workspace.get(SkillRegistryServiceKey);
    registry = {
      list: () => skillViews(workspace),
      install: async (id) => {
        const skill = skillFromId(id);
        return skill ? await service.install(skill) : false;
      },
      uninstall: async (id) => {
        const skill = skillFromId(id);
        return skill ? await service.uninstall(skill) : false;
      },
    };
  }
  await formsOf(shell).skillRegistry({ registry });
}

// --------------------------------------------------------------------------------------------------- Zotero

/**
 * Search the Zotero account and add the picked items to the bibliography (the quick pick of ACT-10). With
 * groups, the library is picked first; with collections, the search covers the whole library (on the server, as
 * you type) or one collection (its items, filtered in the editor).
 */
export async function searchZoteroLibrary(
  shell: AcadusShell,
  workspace: AcadusWorkspace,
): Promise<void> {
  const adapter = workspace.get(ZoteroAdapterKey);
  const bib = workspace.get(BibSyncServiceKey);
  const { prompts } = shell.platform;
  const libraries = await prompts.withProgress(
    { title: 'Reading the Zotero libraries', location: 'window' },
    () => adapter.fetchLibraries(),
  );
  let library: ZoteroLibrary | undefined = libraries[0] ?? PERSONAL_ZOTERO_LIBRARY;
  if (libraries.length > 1) {
    library = await prompts.pick(
      libraryChoices(libraries).map((c) => ({ ...c, picked: c.value === libraries[0] })),
      { title: 'Zotero Library', placeholder: 'Choose the library to search' },
    );
    if (!library) return;
  }
  const chosen = library;
  const collections = await prompts.withProgress(
    { title: 'Reading the Zotero collections', location: 'window' },
    () => adapter.fetchCollections(chosen),
  );
  let scope: ZoteroCollection | undefined;
  if (collections.length > 0) {
    const choices = collectionChoices(collections);
    const answer = await prompts.pick(
      choices.map((c, index) => ({ ...c, value: index })),
      {
        title: `Zotero Library: ${chosen.name}`,
        placeholder: 'Search all items or one collection',
      },
    );
    if (answer === undefined) return;
    scope = choices[answer]?.value;
  }
  let picked: ZoteroItem[] | undefined;
  if (scope) {
    const found = await prompts.withProgress(
      { title: `Reading ${scope.name}`, location: 'window' },
      () => adapter.fetchCollectionItems(chosen, scope.key),
    );
    if (found.error) {
      await prompts.notify({ level: 'warning', message: found.error });
      return;
    }
    if (found.truncated) {
      void prompts.notify({
        level: 'info',
        message: `${scope.name} has more items than the list shows. Search the whole library for the rest.`,
      });
    }
    picked = await searchZotero({
      title: `Zotero Library: ${chosen.name}, ${scope.name}`,
      items: found.items,
      search: () => Promise.resolve({ items: [] }),
    });
  } else {
    picked = await searchZotero({
      title: `Zotero Library: ${chosen.name}`,
      search: (query) => adapter.searchItems(chosen, query),
    });
  }
  if (!picked || picked.length === 0) return;
  const outcomes = await bib.addReferences(picked);
  const failed = outcomes.filter((o) => !o.success);
  await prompts.notify({
    level: failed.length > 0 ? 'warning' : 'info',
    message: outcomes.map((o) => o.message).join('\n'),
  });
}

/** The command `Zotero Library…`: the search quick pick, then the picked items go into the bibliography. */
async function searchZoteroCommand(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(shell, argument, { allowUntracked: true });
  if (workspace) await searchZoteroLibrary(shell, workspace);
}

async function resolveBibConflicts(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(shell, argument);
  if (!workspace) return;
  const resolved = await workspace.get(BibSyncServiceKey).reviewConflicts();
  if (resolved === undefined || resolved === 0) return;
  await shell.platform.prompts.notify({
    level: 'info',
    message: `${resolved} conflict(s) resolved.`,
  });
}

// ------------------------------------------------------------------------------------ Template migration

async function migrateTemplate(shell: AcadusShell, argument?: unknown): Promise<void> {
  const workspace = await targetWorkspace(shell, argument);
  if (!workspace) return;
  const { prompts } = shell.platform;
  const scaffolder = workspace.get(ProjectScaffolderKey);
  const service = workspace.get(TemplateMigrationServiceKey);
  const git = await service.checkGitStatus(workspace.root);
  const templateList = await scaffolder.listTemplates();
  const currentId = await scaffolder.currentTemplateId();
  const targetId = await chooseMigrationTarget({
    prompts,
    templates: templateViews(templateList),
    currentId,
    uncommittedChanges: git.isRepo && !git.isClean ? git.changedFiles.length : undefined,
  });
  if (targetId === undefined) return;

  const configured = workspace.platform.settings.get('acadus.manuscript.root').trim();
  const manuscriptRoot = (configured === '' ? 'paper/' : configured).replace(/\/+$/, '');
  const from = paperTemplateFromId(currentId);
  const to = paperTemplateFromId(targetId);
  let preview;
  try {
    preview = await prompts.withProgress({ title: 'Preparing template migration…' }, (operation) =>
      service.prepareMigration(workspace.root, manuscriptRoot, from, to, operation),
    );
  } catch (error) {
    await prompts.notify({
      level: 'error',
      message: 'Acadus: Template Migration Failed',
      detail: errorText(error),
    });
    return;
  }
  const request = await service.reviewRequest(preview, to);
  const result = await prompts.review({
    ...request,
    title: 'Acadus: Review Template Migration',
    summary: migrationSummary({
      compileSucceeded: preview.compileSucceeded,
      compileErrorSummary: preview.compileErrorSummary,
      agentSummary: preview.claudeSummary,
      infraChanges: service.infraChanges(preview),
    }),
  });
  if (!result) {
    await service.discardMigration(preview);
    return;
  }
  await service.applyPartial(
    workspace.root,
    preview,
    TemplateMigrationService.contentResultsFromReview(result),
    to,
  );
  await prompts.notify({
    level: 'info',
    message: `Migrated to ${to.displayName}. Recompiling now.`,
  });
}

/** The handlers this module contributes. `package.json` declares the commands; the shell loads this table on first use. */
export const FORM_HANDLERS: Readonly<Record<string, Handler>> = {
  'acadus.initializeProject': initializeProject,
  'acadus.migrateTemplate': migrateTemplate,
  'acadus.registerProducer': registerProducer,
  'acadus.declareArtifact': declareArtifact,
  'acadus.explainFreshness': explainFreshness,
  'acadus.openSkillRegistry': openSkillRegistry,
  'acadus.zotero.resolveConflicts': resolveBibConflicts,
  'acadus.searchZoteroLibrary': searchZoteroCommand,
};
