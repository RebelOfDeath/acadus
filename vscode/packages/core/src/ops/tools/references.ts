import { bool, int, objList, optStr, str, strList } from '../args';
import { type BibResolution, ReferencesOps } from '../ReferencesOps';
import type { ToolContext, ToolHandlers } from '../ToolContext';

function ops(context: ToolContext): ReferencesOps {
  return new ReferencesOps(context.workspace);
}

/** Handlers of the references toolset (9 tools). Kotlin: `AcadusReferencesToolset`. */
export const referencesTools: ToolHandlers = {
  acadus_zotero_list_libraries: (context) => ops(context).libraries(),

  acadus_zotero_search: (context, args) =>
    ops(context).search(str(args, 'query'), str(args, 'libraryId'), int(args, 'limit')),

  acadus_zotero_list_collections: (context, args) =>
    ops(context).collections(str(args, 'libraryId')),

  acadus_zotero_collection_items: (context, args) =>
    ops(context).collectionItems(str(args, 'libraryId'), str(args, 'collectionKey')),

  acadus_bib_add_references: (context, args) =>
    ops(context).addReferences(strList(args, 'itemKeys'), str(args, 'libraryId')),

  acadus_bib_remove_reference: (context, args) =>
    ops(context).removeReference(str(args, 'citeKey'), bool(args, 'force')),

  acadus_bib_status: (context) => ops(context).bibliography(),

  acadus_bib_resolve_conflicts: (context, args) =>
    ops(context).resolveConflicts(objList<BibResolution>(args, 'resolutions')),

  // No confirmation: the check reads the .bib file and queries public services; it starts no model.
  acadus_check_citations: (context, args) =>
    context.task('Acadus: checking citations', (operation) =>
      ops(context).checkCitations(
        optStr(args, 'bibPath'),
        bool(args, 'offline'),
        strList(args, 'only'),
        operation,
      ),
    ),
};
