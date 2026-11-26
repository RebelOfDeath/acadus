import { AgentRole } from '../model/agents';
import type { SettingKey, SettingValue } from './settingsRegistry';

type Getter = <K extends SettingKey>(key: K) => SettingValue<K>;

/** Settings with the plugin's blank-input and out-of-range fallbacks applied. */
export interface ResolvedSettings {
  /** The runner for the folder: its own choice, else the default; an unknown name means `acadus-exp`. */
  readonly runner: 'acadus-exp' | 'built-in';
  readonly acadusExpExecutable: string;
  readonly claudeCliExecutable: string;
  readonly codexExecutable: string;
  readonly knowledgeBaseExecutable: string;
  /** Above 0; invalid values read as 5. */
  readonly knowledgeBaseBudgetUsd: number;
  /** Above 0; invalid values read as 10. */
  readonly implementationMaxCostUsd: number;
  /** At least 1. */
  readonly implementationTimeoutMinutes: number;
  readonly agentDefaultEngine: string;
  /** Only the roles that name an engine or a model; blank fields are empty strings. */
  readonly agentRoles: Readonly<Record<string, { engine: string; model: string }>>;
  /** Trimmed; blank reads as `paper/`. */
  readonly manuscriptRoot: string;
  /** Trimmed; blank reads as `acadus-values.tex`. */
  readonly generatedValuesPath: string;
  /** At least 1. */
  readonly executionTimeoutSeconds: number;
}

function nonBlank(value: string, fallback: string): string {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function positive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Compute {@link ResolvedSettings} from raw setting values. One place for the fallbacks that the Kotlin
 * settings classes applied on save (`blank is saved as codex`, `a budget of 0 saves as 5.0`).
 */
export function resolveSettings(get: Getter): ResolvedSettings {
  const kind = get('acadus.runner.kind').trim();
  const defaultRunner = get('acadus.runner.default').trim();
  const pick = kind.length > 0 ? kind : defaultRunner;
  const roles: Record<string, { engine: string; model: string }> = {};
  const raw = get('acadus.agents.roles');
  for (const role of AgentRole.ALL) {
    const entry = raw[role];
    const engine = entry?.engine?.trim() ?? '';
    const model = entry?.model?.trim() ?? '';
    if (engine.length > 0 || model.length > 0) roles[role] = { engine, model };
  }
  return {
    runner: pick === 'built-in' ? 'built-in' : 'acadus-exp',
    acadusExpExecutable: get('acadus.runner.acadusExpExecutable').trim(),
    claudeCliExecutable: nonBlank(get('acadus.agents.claudeCli.executablePath'), 'claude'),
    codexExecutable: nonBlank(get('acadus.agents.codex.executablePath'), 'codex'),
    knowledgeBaseExecutable: nonBlank(get('acadus.knowledgeBase.executablePath'), 'acadus-kb'),
    knowledgeBaseBudgetUsd: positive(get('acadus.knowledgeBase.budgetUsd'), 5),
    implementationMaxCostUsd: positive(get('acadus.implementation.maxCostUsd'), 10),
    implementationTimeoutMinutes: Math.max(
      1,
      Math.trunc(get('acadus.implementation.timeoutMinutes')),
    ),
    agentDefaultEngine: nonBlank(get('acadus.agents.defaultEngine'), 'claude-cli'),
    agentRoles: roles,
    manuscriptRoot: nonBlank(get('acadus.manuscript.root'), 'paper/'),
    generatedValuesPath: nonBlank(get('acadus.latex.generatedValuesPath'), 'acadus-values.tex'),
    executionTimeoutSeconds: Math.max(1, Math.trunc(get('acadus.execution.timeoutSeconds'))),
  };
}
