import { ToolError } from '../../contracts';
import { type GivenOperation, SlideTools } from '../../slides/tools';
import { bool, int, objList, optNum, optStr, str } from '../args';
import { ICONS_ONLINE } from './tikz';
import { ImageToolResult, type ToolContext, type ToolHandlers } from '../ToolContext';

function tools(context: ToolContext): SlideTools {
  return new SlideTools(context.workspace);
}

/**
 * Handlers of the slides toolset (7 tools). VS Code and `acadus mcp` only, like the diagram toolset: they are listed
 * in `tools/parity/mcp-tools-vscode.json`.
 */
export const slidesTools: ToolHandlers = {
  acadus_slides_list: (context, args) => tools(context).list(optStr(args, 'file')),

  acadus_slides_inspect: (context, args) =>
    context.task('Acadus: measuring slides', (operation) =>
      tools(context).inspect(str(args, 'file'), optNum(args, 'slide'), operation.token),
    ),

  acadus_slides_edit: (context, args) =>
    context.task('Acadus: editing slides', (operation) =>
      tools(context).edit(
        str(args, 'file'),
        objList<GivenOperation>(args, 'operations'),
        { dryRun: bool(args, 'dryRun'), expectedHash: optStr(args, 'expectedHash') },
        operation.token,
        () => context.confirm(...ICONS_ONLINE),
      ),
    ),

  async acadus_slides_render(context, args) {
    const { result, images } = await context.task('Acadus: compiling a slide', (operation) =>
      tools(context).render(
        str(args, 'file'),
        int(args, 'slide'),
        optNum(args, 'step'),
        optNum(args, 'widthPx'),
        operation.token,
      ),
    );
    return new ImageToolResult(result, images);
  },

  acadus_slides_create: (context, args) =>
    tools(context).create(str(args, 'file'), str(args, 'template'), {
      title: optStr(args, 'title'),
      author: optStr(args, 'author'),
    }),

  async acadus_slides_templates(context, args) {
    const action = str(args, 'action');
    const needed = (name: string): string => {
      const value = optStr(args, name);
      if (value === null) throw new ToolError(`The action ${action} needs ${name}.`);
      return value;
    };
    switch (action) {
      case 'list':
        return await tools(context).templates();
      case 'apply':
        return await tools(context).applyTemplate(
          needed('template'),
          needed('file'),
          bool(args, 'dryRun'),
        );
      case 'add':
        return await context.task('Acadus: adding a slide template', (operation) =>
          tools(context).addTemplate(
            needed('from'),
            {
              name: optStr(args, 'name'),
              description: optStr(args, 'description'),
              to: str(args, 'to'),
            },
            (absolute) =>
              context.confirm(
                'Acadus: add a slide template',
                `An AI agent wants to add a slide template. This place is outside the project:\n${absolute}`,
              ),
            operation.token,
          ),
        );
      default:
        throw new ToolError('action is list, apply or add.');
    }
  },

  acadus_slides_export: (context, args) =>
    context.task('Acadus: exporting slides', (operation) =>
      tools(context).export(
        str(args, 'file'),
        {
          format: str(args, 'format'),
          output: optStr(args, 'output'),
          pictures: bool(args, 'pictures'),
          handout: bool(args, 'handout'),
          overwrite: bool(args, 'overwrite'),
        },
        (absolute) =>
          context.confirm(
            'Acadus: save an export outside the project',
            `An AI agent wants to write the slides to this file, which is outside the project:\n${absolute}`,
          ),
        operation.token,
      ),
    ),
};
