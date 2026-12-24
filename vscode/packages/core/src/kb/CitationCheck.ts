import type { AcadusWorkspace, Operation } from '../contracts';
import { NO_OPERATION } from '../contracts';
import { BibSyncServiceKey } from '../references/BibSyncService';
import { projectBibFiles } from '../references/projectBibFiles';
import type { CiteCheckReport } from './CiteCheckReport';
import { KnowledgeBaseError } from './errors';
import { KnowledgeBaseServiceKey } from './KnowledgeBaseService';

/** What the Check Citations command and the `acadus_check_citations` tool share: which `.bib` file to check. Kotlin: `CitationCheck`. */
export const NO_BIBLIOGRAPHY =
  'No bibliography found. Declare the .bib file with \\bibliography{} or \\addbibresource{} in the root document.';

/**
 * The `.bib` file the manuscript's root document declares first, else the Zotero bibliography file, else the first
 * `.bib` file in the project; `undefined` when there is none.
 */
export async function manuscriptBibliography(
  workspace: AcadusWorkspace,
): Promise<string | undefined> {
  const declared = (await workspace.get(BibSyncServiceKey).bibliographyFiles())[0];
  return declared ?? (await projectBibFiles(workspace))[0];
}

/**
 * Checks `bib` (default: {@link manuscriptBibliography}) with `acadus-kb cite-check`. Rejects with a
 * {@link KnowledgeBaseError} whose message is for the person: acadus-kb missing or too old, no bibliography,
 * a usage error. Resolves with the file that was checked and the report, problems or not.
 */
export async function runCitationCheck(
  workspace: AcadusWorkspace,
  options: { bib?: string; offline?: boolean; only?: readonly string[] } = {},
  operation: Operation = NO_OPERATION,
): Promise<{ file: string; report: CiteCheckReport }> {
  const kb = workspace.get(KnowledgeBaseServiceKey);
  const problem = await kb.citeCheckProblem();
  if (problem !== undefined) throw new KnowledgeBaseError(problem);
  const file = options.bib ?? (await manuscriptBibliography(workspace));
  if (file === undefined) throw new KnowledgeBaseError(NO_BIBLIOGRAPHY);
  if ((await workspace.platform.fs.stat(file))?.type !== 'file') {
    throw new KnowledgeBaseError(`No such file: ${file}`);
  }
  const report = await kb.checkCitations(
    file,
    {
      ...(options.offline !== undefined ? { offline: options.offline } : {}),
      ...(options.only !== undefined ? { only: options.only } : {}),
    },
    operation,
  );
  return { file, report };
}
