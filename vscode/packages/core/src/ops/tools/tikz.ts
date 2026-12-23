import { TikzTools, type TikzOperation } from '../../tikz/tools';
import { bool, objList, optNum, optStr, str } from '../args';
import { ImageToolResult, type ToolContext, type ToolHandlers } from '../ToolContext';

function tools(context: ToolContext): TikzTools {
  return new TikzTools(context.workspace);
}

/**
 * Handlers of the diagram toolset (5 tools). VS Code and `acadus mcp` only: the JetBrains plugin does not have
 * them, so they are listed in `tools/parity/mcp-tools-vscode.json` and not in the catalogue of the plugin.
 */
export const tikzTools: ToolHandlers = {
  acadus_tikz_list: (context, args) => tools(context).list(optStr(args, 'file')),

  acadus_tikz_inspect: (context, args) =>
    tools(context).inspect(
      str(args, 'file'),
      optNum(args, 'picture'),
      optNum(args, 'columnWidthCm'),
    ),

  acadus_tikz_edit: (context, args) =>
    tools(context).edit(
      str(args, 'file'),
      optNum(args, 'picture'),
      objList<TikzOperation>(args, 'operations'),
      {
        dryRun: bool(args, 'dryRun'),
        expectedHash: optStr(args, 'expectedHash'),
        columnWidthCm: optNum(args, 'columnWidthCm'),
      },
    ),

  async acadus_tikz_render(context, args) {
    const { result, images } = await context.task('Acadus: compiling TikZ picture', (operation) =>
      tools(context).render(str(args, 'file'), optNum(args, 'picture'), operation.token),
    );
    return new ImageToolResult(result, images);
  },

  async acadus_tikz_import_image(context, args) {
    return await tools(context).importImage(
      str(args, 'image'),
      str(args, 'file'),
      optStr(args, 'name'),
      (absolute) =>
        context.confirm(
          'Acadus: copy an image into the project',
          `An AI agent wants to copy this file, which is outside the project, into it:\n${absolute}`,
        ),
    );
  },
};
