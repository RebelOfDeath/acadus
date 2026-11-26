import * as core from '@acadus/core';
import { boot, say } from './common';

export async function run(): Promise<void> {
  const { shell } = await boot();
  const workspace = shell.workspaces.list()[0]!;
  const keys = [
    'PropagationServiceKey', 'ProvenanceGraphServiceKey', 'ExperimentPromotionKey', 'RunMonitorKey', 'RunExportServiceKey',
    'ZoteroAdapterKey', 'BibSyncServiceKey', 'TargetCatalogKey', 'ExperimentServiceKey', 'AcadusExpInstallerKey', 'AcadusExpKey',
    'ArsAdapterKey', 'RunRecordStoreKey', 'LaTeXPdfSyncServiceKey', 'KnowledgeBaseServiceKey', 'SkillRegistryServiceKey',
    'ProjectScaffolderKey', 'TemplateMigrationServiceKey', 'AgentEngineRegistryKey', 'FeedbackServiceKey', 'ImplementationServiceKey', 'PlanServiceKey',
  ] as const;
  const missing: string[] = [];
  for (const name of keys) {
    const key = (core as unknown as Record<string, core.ServiceKey<unknown>>)[name];
    if (!key) { missing.push(`${name}(not exported)`); continue; }
    if (workspace.tryGet(key) === undefined) missing.push(name);
  }
  say('STUBS', missing.length === 0, `services not registered in a live workspace: ${JSON.stringify(missing)}`);
}
