import { objList, optStr, str } from '../args';
import { type ConflictResolution, OverleafOps } from '../OverleafOps';
import type { ToolContext, ToolHandlers } from '../ToolContext';

function ops(context: ToolContext): OverleafOps {
  return new OverleafOps(context.workspace, context.session);
}

/** Handlers of the Overleaf toolset (5 tools). Kotlin: `AcadusOverleafToolset`. */
export const overleafTools: ToolHandlers = {
  acadus_overleaf_connect: (context, args) =>
    ops(context).connect(str(args, 'remoteUrl'), optStr(args, 'token')),

  acadus_overleaf_pull: (context) =>
    context.task('Acadus: pulling from Overleaf', (operation) => ops(context).pull(operation)),

  async acadus_overleaf_push(context) {
    await context.confirm(
      'Acadus: push to Overleaf',
      'An AI agent wants to push the local manuscript to the connected Overleaf project.',
    );
    return await context.task('Acadus: pushing to Overleaf', (operation) =>
      ops(context).push(operation),
    );
  },

  acadus_overleaf_show_conflict: (context, args) =>
    Promise.resolve(ops(context).showConflict(str(args, 'path'))),

  acadus_overleaf_resolve_conflicts: (context, args) =>
    ops(context).resolve(objList<ConflictResolution>(args, 'resolutions')),
};
