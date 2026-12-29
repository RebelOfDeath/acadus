// Icons on a slide: an agent names one, and the slide engine gets it as a picture in TikZ.
import type { AcadusWorkspace } from '../../contracts';
import { ToolError } from '../../contracts';
import { iconComment } from '../../tikz/tools/operations';
import { TikzEngineKey } from '../../tikz/tools/engine';
import { loadIcons } from '../../tikz/tools/loadIcons';
import type { GivenOperation } from './operations';

const SIZE_CM = 1.5;
const COLOR = 'structure.fg';

/** Where an operation names an icon: the new content, or the operation itself. */
function wantedBy(operation: GivenOperation): Record<string, unknown> | undefined {
  if (operation.op === 'setIcon') return operation;
  const content = operation['content'] ?? operation['element'];
  if (operation.op !== 'insertElement' || typeof content !== 'object' || content === null)
    return undefined;
  return (content as { kind?: unknown }).kind === 'icon'
    ? (content as Record<string, unknown>)
    : undefined;
}

/** The operations with each icon as the TikZ picture it stands for. */
export async function withIcons(
  workspace: AcadusWorkspace,
  operations: readonly GivenOperation[],
  confirmOnline: () => Promise<void>,
): Promise<GivenOperation[]> {
  const wanted = operations.map(wantedBy);
  if (!wanted.some(Boolean)) return [...operations];
  const refuse = (at: number, reason: string): never => {
    throw new ToolError(
      `Operation ${at + 1} (${operations[at]?.op}) was refused: ${reason} Nothing was changed.`,
    );
  };
  const ids = wanted.map((given, at) => {
    if (!given) return undefined;
    const { icon, width, color } = given;
    if (typeof icon !== 'string' || icon.trim() === '')
      return refuse(at, 'it needs `icon`, an id of acadus_tikz_search_icons.');
    if (
      width !== null &&
      width !== undefined &&
      !(typeof width === 'number' && width > 0 && width <= 30)
    )
      refuse(at, '`width` is the size of the icon in cm.');
    if (
      color !== null &&
      color !== undefined &&
      !(typeof color === 'string' && /^[\w.!-]+$/.test(color))
    )
      refuse(at, '`color` is a color as LaTeX names it, such as structure.fg or red!70!black.');
    return icon.trim();
  });
  const loader = workspace.tryGet(TikzEngineKey);
  if (!loader) throw new ToolError('The diagram engine is not available in this build.');
  const icons = await loadIcons(
    workspace,
    ids.flatMap((id) => id ?? []),
    confirmOnline,
  );
  const engine = await loader.load();
  return operations.map((operation, at) => {
    const [given, id] = [wanted[at], ids[at]];
    if (!given || id === undefined) return operation;
    const icon =
      icons.get(id) ??
      refuse(at, `there is no icon ${id}. Find one with acadus_tikz_search_icons.`);
    let source: string;
    try {
      source = engine.iconPicture(icon.shape, {
        size: (given['width'] as number | null | undefined) ?? SIZE_CM,
        color: (given['color'] as string | null | undefined) ?? COLOR,
        comment: iconComment(icon),
      });
    } catch (error) {
      return refuse(at, error instanceof Error ? error.message : String(error));
    }
    if (operation.op === 'setIcon')
      return { op: 'setSource', element: operation['element'], source };
    const rest = { ...operation };
    delete rest['element'];
    // `element` names the content in the engine's form of an operation.
    return { ...rest, op: 'insertElement', content: { kind: 'tikz', source } };
  });
}
