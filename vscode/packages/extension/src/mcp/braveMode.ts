/** The setting that turns brave mode on: run Acadus agent tools that execute code or publish without asking first (AGT-25). */
export const BRAVE_MODE_SETTING = 'acadus.mcp.braveMode';

/** The parts of `WorkspaceConfiguration.inspect` that brave mode reads. */
export interface InspectedSetting {
  globalValue?: unknown;
  globalLocalValue?: unknown;
  globalRemoteValue?: unknown;
  workspaceValue?: unknown;
  workspaceFolderValue?: unknown;
}

/**
 * Brave mode is on only when the user turned it on in their own settings (user scope, local or remote). A
 * value in `.vscode/settings.json` or a folder is ignored, so a repository cannot switch it on for whoever
 * opens it. A value that is not `true`, and a failure to read it, count as off.
 */
export function readBraveMode(inspect: () => InspectedSetting | undefined): boolean {
  try {
    const found = inspect();
    if (!found) return false;
    return (
      found.globalValue === true ||
      found.globalLocalValue === true ||
      found.globalRemoteValue === true
    );
  } catch {
    return false;
  }
}
