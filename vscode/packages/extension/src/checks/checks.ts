import {
  type AcadusWorkspace,
  AgentEngineRegistryKey,
  LaTeXToolchainCheck,
  type NotifyOptions,
  resolveSettings,
  testAiConnection,
  ZoteroAdapterKey,
} from '@acadus/core';

/** The result of a check as a notification. `retry` ids name the action the notice offers. */
export type CheckNotice = NotifyOptions<'install-toolchain' | 'open-settings'>;

/** Acadus: Validate LaTeX Toolchain (ACT-111): `<engine> --version`, with the install page when it is missing. */
export async function validateLatexToolchain(workspace: AcadusWorkspace): Promise<CheckNotice> {
  const engine = workspace.platform.settings.get('acadus.latex.engine');
  const result = await new LaTeXToolchainCheck(workspace.platform.process).validate(engine);
  return result.found
    ? { level: 'info', message: 'LaTeX toolchain check', detail: `Found: ${result.detail}` }
    : {
        level: 'warning',
        message: 'LaTeX toolchain check',
        detail: `Not found on PATH. ${result.detail}`,
        actions: [{ id: 'install-toolchain', label: 'Install LaTeX…' }],
      };
}

/** Acadus: Test Zotero Connection (ACT-107). */
export async function testZoteroConnection(workspace: AcadusWorkspace): Promise<CheckNotice> {
  const result = await workspace.get(ZoteroAdapterKey).testConnection();
  return {
    level: result.connected ? 'info' : 'warning',
    message: 'Zotero connection',
    detail: result.detail,
    ...(result.connected
      ? {}
      : { actions: [{ id: 'open-settings' as const, label: 'Open Acadus Settings' }] }),
  };
}

/** Acadus: Test AI Rewrite Connection (ACT-110): one token to the configured endpoint. */
export async function testRewriteConnection(workspace: AcadusWorkspace): Promise<CheckNotice> {
  const result = await testAiConnection(workspace);
  return {
    level: result.ok ? 'info' : 'warning',
    message: 'AI rewrite connection',
    detail: result.message,
    ...(result.ok
      ? {}
      : { actions: [{ id: 'open-settings' as const, label: 'Open Acadus Settings' }] }),
  };
}

/** The program a configured engine runs, from the settings: the Claude and Codex paths; other engines have none. */
export function engineExecutable(workspace: AcadusWorkspace, engineId: string): string | null {
  const settings = resolveSettings((key) => workspace.platform.settings.get(key));
  if (engineId === 'claude-cli') return settings.claudeCliExecutable;
  if (engineId === 'codex-cli') return settings.codexExecutable;
  return null;
}

/** The ids of the installed engines, for the picker. */
export function engineIds(workspace: AcadusWorkspace): string[] {
  return workspace.get(AgentEngineRegistryKey).ids();
}

/** Acadus: Check Agent Engine (ACT-109, AGT-18): the engine's own check, with the configured program. */
export async function checkAgentEngine(
  workspace: AcadusWorkspace,
  engineId: string,
): Promise<CheckNotice> {
  const status = await workspace
    .get(AgentEngineRegistryKey)
    .check(engineId, engineExecutable(workspace, engineId));
  return {
    level: status.available ? 'info' : 'warning',
    message: `Engine ${engineId}: ${status.available ? 'available' : 'not available'}`,
    detail: status.detail,
    ...(status.available
      ? {}
      : { actions: [{ id: 'open-settings' as const, label: 'Open Acadus Settings' }] }),
  };
}
