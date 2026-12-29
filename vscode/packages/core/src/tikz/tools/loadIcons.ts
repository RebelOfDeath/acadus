import { ToolError } from '../../contracts';
import type { AcadusWorkspace } from '../../contracts/workspace';
import { type FoundIcon, TikzIconServiceKey } from '../TikzIconService';

/** The icons with these ids. One that is not known here is fetched when the person allows it. */
export async function loadIcons(
  workspace: AcadusWorkspace,
  ids: readonly string[],
  confirmOnline: () => Promise<void>,
): Promise<Map<string, FoundIcon>> {
  const service = workspace.get(TikzIconServiceKey);
  const out = new Map<string, FoundIcon>();
  let online: boolean | undefined;
  for (const id of new Set(ids)) {
    let icon = await service.get(id, { online: false });
    if (!icon) {
      if (online === undefined) {
        online = await service.isOnline();
        if (!online) await confirmOnline();
        online = true;
      }
      icon = await service.get(id, { online }).catch((error: unknown) => {
        throw new ToolError(
          `The icon ${id} could not be loaded: ${error instanceof Error ? error.message : String(error)}. Nothing was changed.`,
        );
      });
    }
    if (icon) out.set(id, icon);
  }
  return out;
}
