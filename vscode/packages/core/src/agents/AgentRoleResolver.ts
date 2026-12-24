import { AcadusConfigKey } from '../config/AcadusConfig';
import { type AcadusWorkspace, type Settings, resolveSettings } from '../contracts';
import type { ResolvedRole } from '../contracts/agents';
import { AgentRole } from '../model/agents';

/** The engine of last resort. Kotlin: `AgentRoleResolver.FALLBACK_ENGINE`. */
export const FALLBACK_ENGINE = 'claude-cli';

/** The engine id of the OpenAI-compatible HTTP engine. */
export const OPENAI_COMPATIBLE = 'openai-compatible';

/** The AI rewrite backend: the choice made before roles existed. Kotlin: `AiBackend`. */
export type AiBackend = 'claude-cli' | 'http' | 'none';

/** The roles that work on the manuscript's prose, which the AI rewrite backend covers. */
function isProseRole(role: string): boolean {
  return role === AgentRole.REWRITE || role === AgentRole.TEXT_CHECK;
}

function nonBlank(value: string | undefined | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Turns a role into an engine and a model. Nothing here switches engine because one is missing: the
 * result is only what the person configured, and a job that cannot run says so. Kotlin: `AgentRoleResolver`.
 *
 * Engine, first match wins:
 * 1. `acadus.agents.roles.<role>.engine` in a `.acadus/acadus.conf` file
 * 2. the role's row in the `acadus.agents.roles` setting
 * 3. for `rewrite` and `text-check`, the AI rewrite backend chosen before roles existed (`claude-cli` maps to
 *    `claude-cli`, `http` to `openai-compatible`)
 * 4. `acadus.agents.default-engine` in a `.acadus/acadus.conf` file
 * 5. the `acadus.agents.defaultEngine` setting (blank reads as `claude-cli`)
 *
 * Model, first match wins: the same file key (`...model`), the role's row, and for `rewrite` and
 * `text-check` on `claude-cli` the Claude CLI model that the AI settings already hold.
 */
export class AgentRoleResolver {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get settings(): Settings {
    return this.workspace.platform.settings;
  }

  private get config() {
    return this.workspace.get(AcadusConfigKey);
  }

  async resolve(role: string): Promise<ResolvedRole> {
    const config = this.config;
    const resolved = resolveSettings((key) => this.settings.get(key));
    const row = resolved.agentRoles[role];

    const engine =
      (await config.agentRoleOverride(role, 'engine')) ??
      nonBlank(row?.engine) ??
      (await this.legacyEngine(role)) ??
      (await this.defaultEngine());

    let model = (await config.agentRoleOverride(role, 'model')) ?? nonBlank(row?.model);
    if (model === null && isProseRole(role) && engine === 'claude-cli') {
      model = nonBlank(
        await config.resolveClaudeCliModel(this.settings.get('acadus.ai.claudeCli.model')),
      );
    }
    return { role, engineId: engine, model };
  }

  async defaultEngine(): Promise<string> {
    return (
      (await this.config.agentDefaultEngineOverride()) ??
      resolveSettings((key) => this.settings.get(key)).agentDefaultEngine
    );
  }

  /**
   * The AI rewrite backend in force: a provider set in a `.acadus/acadus.conf` file wins over the setting,
   * because it always has.
   */
  async rewriteBackend(): Promise<AiBackend> {
    let provider: string | null;
    try {
      provider = await this.config.aiProviderOverride();
    } catch {
      provider = null;
    }
    switch (provider) {
      case 'none':
      case 'http':
      case 'claude-cli':
        return provider;
      default:
        return this.settings.get('acadus.ai.backend');
    }
  }

  private async legacyEngine(role: string): Promise<string | null> {
    if (!isProseRole(role)) return null;
    switch (await this.rewriteBackend()) {
      case 'claude-cli':
        return 'claude-cli';
      case 'http':
        return OPENAI_COMPATIBLE;
      default:
        return null;
    }
  }
}

/** One row of the role table: blank fields mean "default engine" and "the engine's own model". */
export interface AgentRoleRow {
  engine: string;
  model: string;
}

/** The role table as (engine, model) per known role, blank where nothing is chosen. Kotlin: `AgentRoleResolver.rows`. */
export function agentRoleRows(settings: Settings): Record<string, AgentRoleRow> {
  const saved = settings.get('acadus.agents.roles');
  const rows: Record<string, AgentRoleRow> = {};
  for (const role of AgentRole.ALL) {
    rows[role] = { engine: saved[role]?.engine ?? '', model: saved[role]?.model ?? '' };
  }
  return rows;
}

/**
 * The value to store in `acadus.agents.roles` for `rows`: trimmed, and without rows that choose neither an
 * engine nor a model. Kotlin: `AgentRoleResolver.saveRows`.
 */
export function agentRolesToSave(
  rows: Readonly<Record<string, Partial<AgentRoleRow>>>,
): Record<string, { engine?: string; model?: string }> {
  const out: Record<string, { engine?: string; model?: string }> = {};
  for (const role of AgentRole.ALL) {
    const row = rows[role];
    const engine = row?.engine?.trim() ?? '';
    const model = row?.model?.trim() ?? '';
    if (engine === '' && model === '') continue;
    out[role] = { engine, model };
  }
  return out;
}

/**
 * The engines a picker offers: the installed ones, then the saved choice when it is not installed any
 * more, so a retired engine stays visible and selectable.
 */
export function engineChoices(
  installed: readonly string[],
  saved: string | null | undefined,
): string[] {
  const choices = [...installed];
  const kept = saved?.trim();
  if (kept && !choices.includes(kept)) choices.push(kept);
  return choices;
}

/** The setting that holds the program path of an engine, or `undefined` for engines that run no program. */
export function enginePathSetting(
  engineId: string,
): 'acadus.agents.claudeCli.executablePath' | 'acadus.agents.codex.executablePath' | undefined {
  switch (engineId) {
    case 'claude-cli':
      return 'acadus.agents.claudeCli.executablePath';
    case 'codex-cli':
      return 'acadus.agents.codex.executablePath';
    default:
      return undefined;
  }
}
