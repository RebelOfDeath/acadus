import type { Settings } from '@acadus/core';

/** The setting that turns brave mode on: run Acadus agent tools that execute code or publish without asking first (AGT-25). */
export const BRAVE_MODE_SETTING = 'acadus.mcp.braveMode';

/**
 * Brave mode is on only when the user turned it on in their own settings. The setting has scope `machine`,
 * which the editor never takes from a workspace, and this reads the user value alone, so a value in
 * `.vscode/settings.json` or a folder cannot switch it on for whoever opens a repository. A value that is not
 * `true`, no open folder to read through, and a read error all count as off.
 */
export function readBraveMode(settings: Pick<Settings, 'inspect'> | undefined): boolean {
  try {
    return settings?.inspect(BRAVE_MODE_SETTING).user === true;
  } catch {
    return false;
  }
}
