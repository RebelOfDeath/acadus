import * as core from '@acadus/core';
import { getExtension, waitFor } from '../../../../packages/extension/test/suite/util';

/** Which service keys behind the "not available in this build yet" fallbacks are registered in a real workspace. */
export async function run(): Promise<void> {
  const ext = getExtension();
  await waitFor(() => ext.isActive, 30_000);
  const shell = ext.exports.shell;
  await shell.workspaces.ready;
  const ws = shell.workspaces.list()[0]!;
  const names = ['ProvenanceGraphServiceKey', 'PropagationServiceKey', 'StalenessDetectorKey', 'LaTeXPdfSyncServiceKey', 'RunRecordStoreKey', 'RunMonitorKey', 'TargetCatalogKey', 'OverleafSyncServiceKey', 'ExperimentPromotionKey', 'BibSyncServiceKey', 'ZoteroAdapterKey', 'RunExportServiceKey', 'PythonArtifactHeuristicsKey', 'LaTeXCompilationServiceKey', 'KnowledgeBaseServiceKey', 'KbTabOpenerKey', 'ExperimentServiceKey', 'ArsAdapterKey', 'AcadusExpKey', 'AcadusExpInstallerKey', 'ProjectScaffolderKey', 'TemplateMigrationServiceKey', 'SkillRegistryServiceKey', 'ManifestWriteServiceKey', 'ManuscriptLatexKey'];
  const missing: string[] = [];
  for (const n of names) {
    const key = (core as unknown as Record<string, core.ServiceKey<unknown>>)[n];
    if (!key) missing.push(`${n}(not exported)`);
    else if (!ws.has(key)) missing.push(n);
  }
  console.log(`PROBE services checked=${names.length} unregistered=${JSON.stringify(missing)}`);
}
