import { AcadusConfigKey } from '../config/AcadusConfig';
import { ToolError } from '../contracts/errors';
import { AgentEngineRegistryKey } from '../contracts/agents';
import { AiRewriteServiceKey } from '../contracts/services';
import { NO_OPERATION, type Operation } from '../contracts/progress';
import {
  type SettingKey,
  type SettingValue,
  validateSettingValue,
} from '../contracts/settingsRegistry';
import type { AcadusWorkspace } from '../contracts/workspace';
import { AgentRole } from '../model/agents';
import { FALLBACK_ENGINE, agentRoleRows, agentRolesToSave } from '../agents/AgentRoleResolver';
import { BiberThinCopy } from '../latex/BiberThinCopy';
import { LaTeXToolchainCheck, latexInstallUrl } from '../latex/LaTeXToolchainCheck';
import { javaDoubleToString } from '../manifest/javaDouble';
import { OverleafCredentialsKey } from '../overleaf/OverleafCredentials';
import { OverleafSyncServiceKey } from '../overleaf/OverleafSyncService';
import { effectiveOverleafUrl } from '../overleaf/OverleafUrlNormalizer';
import { ZoteroAdapterKey } from '../references/ZoteroAdapter';
import { ProjectScaffolderKey } from '../scaffold/ProjectScaffolder';
import { toolError } from './support';

/** One setting as `acadus_get_settings` lists it. Kotlin: `SettingInfo`. */
export interface SettingInfo {
  key: string;
  /** `ide` (user settings) or `project` (the folder's settings). */
  scope: string;
  type: string;
  value: string;
  allowedValues: string[] | null;
  writable: boolean;
  description: string;
}

/** Kotlin: `EffectiveAiConfig`. */
export interface EffectiveAiConfig {
  providerOverrideFromConf: string | null;
  httpBaseUrl: string;
  httpModel: string;
  claudeCliPath: string;
  claudeCliModel: string;
  rewriteContext: string;
  rewriteBackendAvailable: boolean;
}

/** Kotlin: `SecretPresence`. */
export interface SecretPresence {
  aiApiKey: boolean;
  overleafToken: boolean;
  overleafAccountToken: boolean;
}

/** Kotlin: `SettingsReport`. */
export interface SettingsReport {
  settings: SettingInfo[];
  effectiveAi: EffectiveAiConfig;
  secretsConfigured: SecretPresence;
  confFiles: string[];
}

/** Kotlin: `CheckResult`. */
export interface CheckResult {
  ok: boolean;
  detail: string;
}

/** Kotlin: `EnvironmentReport`. */
export interface EnvironmentReport {
  latexEngine: string;
  latex: CheckResult;
  latexInstallUrl: string | null;
  biber: CheckResult;
  bibtex: CheckResult;
  aiBackend: string;
  rewriteBackendAvailable: boolean;
  claudeCli: CheckResult | null;
  overleafConnected: boolean;
  zotero: CheckResult | null;
}

/** One entry of the settings table: how to read it, whether and how it can be written. Kotlin: `SettingsOps.Setting`. */
export interface Setting {
  key: string;
  scope: 'ide' | 'project';
  type: 'string' | 'boolean' | 'integer' | 'enum' | 'number';
  description: string;
  allowed: string[] | null;
  /** Changing it decides which program Acadus later runs, so the user confirms it. */
  choosesExecutable: boolean;
  get(): Promise<string>;
  /** Absent for a read-only setting. */
  set?(value: string): Promise<void>;
}

/** A wire enum: the Kotlin name (`CLAUDE_CLI`) for the registry's value (`claude-cli`). */
function wireName(value: string): string {
  return value.toUpperCase().replaceAll('-', '_');
}

/**
 * One table of every user-facing setting, so get and update cannot drift apart. The keys, scopes, enum
 * spellings and messages are the Kotlin ones (`SettingsOps`); a key maps to the `acadus.*` setting named in
 * the registry (`tools/parity/settings.md`, SET-27). `ide` keys write to user settings, `project` keys to the
 * folder's settings (decision D1). Seed-only copies, dead flags and UI bookkeeping are left out on purpose,
 * as in Kotlin.
 */
export class SettingsOps {
  readonly settings: Setting[];

  constructor(private readonly workspace: AcadusWorkspace) {
    this.settings = this.buildTable();
  }

  private get platform() {
    return this.workspace.platform;
  }

  private raw<K extends SettingKey>(key: K): SettingValue<K> {
    return this.platform.settings.get(key);
  }

  private rawText(key: SettingKey): string {
    const value: unknown = this.raw(key);
    return typeof value === 'string' ? value : JSON.stringify(value);
  }

  private async write(
    key: SettingKey,
    value: unknown,
    scope: 'ide' | 'project',
    settingKey: string,
    describeProblem?: (problem: string) => string,
  ): Promise<void> {
    const problem = validateSettingValue(key, value);
    if (problem !== undefined) {
      throw new ToolError(
        describeProblem ? describeProblem(problem) : `Setting '${settingKey}': ${problem}.`,
      );
    }
    await this.platform.settings.update(
      key,
      value as never,
      scope === 'ide' ? 'user' : 'workspace',
    );
  }

  private string(
    key: string,
    scope: 'ide' | 'project',
    description: string,
    registryKey: SettingKey,
    options: {
      choosesExecutable?: boolean;
      transform?: (value: string) => string;
      /** Values the registry accepts, when it limits them (reported as the error text). */
      oneOf?: readonly string[];
    } = {},
  ): Setting {
    return {
      key,
      scope,
      type: 'string',
      description,
      allowed: null,
      choosesExecutable: options.choosesExecutable ?? false,
      get: () => Promise.resolve(this.rawText(registryKey)),
      set: (value) =>
        this.write(
          registryKey,
          options.transform ? options.transform(value) : value,
          scope,
          key,
          (problem) =>
            options.oneOf
              ? `Setting '${key}' takes one of ${options.oneOf.join(', ')}, not '${value}'.`
              : `Setting '${key}': ${problem}.`,
        ),
    };
  }

  private boolean(
    key: string,
    scope: 'ide' | 'project',
    description: string,
    registryKey: SettingKey,
  ): Setting {
    return {
      key,
      scope,
      type: 'boolean',
      description,
      allowed: ['true', 'false'],
      choosesExecutable: false,
      get: () => Promise.resolve(this.rawText(registryKey)),
      set: (value) => {
        if (value !== 'true' && value !== 'false') {
          return Promise.reject(
            new ToolError(`Setting '${key}' takes true or false, not '${value}'.`),
          );
        }
        return this.write(registryKey, value === 'true', scope, key);
      },
    };
  }

  private integer(
    key: string,
    scope: 'ide' | 'project',
    description: string,
    min: number,
    max: number,
    registryKey: SettingKey,
  ): Setting {
    return {
      key,
      scope,
      type: 'integer',
      description: `${description} Range ${min} to ${max}.`,
      allowed: null,
      choosesExecutable: false,
      get: () => Promise.resolve(this.rawText(registryKey)),
      set: (value) => {
        const n = /^[+-]?\d+$/.test(value) ? Number.parseInt(value, 10) : Number.NaN;
        if (!Number.isInteger(n) || n < min || n > max) {
          return Promise.reject(
            new ToolError(
              `Setting '${key}' takes an integer from ${min} to ${max}, not '${value}'.`,
            ),
          );
        }
        return this.write(registryKey, n, scope, key);
      },
    };
  }

  /** `allowed` is the Kotlin enum names in their order; the registry stores the lower-case, hyphenated form. */
  private enumeration(
    key: string,
    scope: 'ide' | 'project',
    description: string,
    allowed: readonly string[],
    registryKey: SettingKey,
  ): Setting {
    return {
      key,
      scope,
      type: 'enum',
      description,
      allowed: [...allowed],
      choosesExecutable: false,
      get: () => Promise.resolve(wireName(this.rawText(registryKey))),
      set: (value) => {
        const match = allowed.find((name) => name.toLowerCase() === value.toLowerCase());
        if (match === undefined) {
          return Promise.reject(
            new ToolError(`Setting '${key}' takes one of ${allowed.join(', ')}, not '${value}'.`),
          );
        }
        return this.write(registryKey, match.toLowerCase().replaceAll('_', '-'), scope, key);
      },
    };
  }

  private readOnly(
    key: string,
    scope: 'ide' | 'project',
    type: Setting['type'],
    description: string,
    get: () => Promise<string> | string,
  ): Setting {
    return {
      key,
      scope,
      type,
      description,
      allowed: null,
      choosesExecutable: false,
      get: () => Promise.resolve(get()),
    };
  }

  private async setAgentRow(
    role: string,
    patch: { engine?: string; model?: string },
  ): Promise<void> {
    const rows: Record<string, { engine: string; model: string }> = {
      ...agentRoleRows(this.platform.settings),
    };
    const old = rows[role] ?? { engine: '', model: '' };
    rows[role] = { engine: patch.engine ?? old.engine, model: patch.model ?? old.model };
    await this.write('acadus.agents.roles', agentRolesToSave(rows), 'ide', `agent.${role}`);
  }

  private buildTable(): Setting[] {
    const kbBudget = () => javaDoubleToString(this.raw('acadus.knowledgeBase.budgetUsd'));
    const base: Setting[] = [
      this.enumeration(
        'aiBackend',
        'ide',
        'Backend that proposes prose rewrites when a bound value changes; a .acadus/acadus.conf provider wins over it.',
        ['CLAUDE_CLI', 'HTTP', 'NONE'],
        'acadus.ai.backend',
      ),
      this.string(
        'httpEndpointBaseUrl',
        'ide',
        'Base URL of an OpenAI-compatible endpoint for the HTTP backend.',
        'acadus.ai.http.baseUrl',
      ),
      this.string(
        'httpModelName',
        'ide',
        'Model name for the HTTP backend.',
        'acadus.ai.http.model',
      ),
      this.string(
        'claudeCliExecutablePath',
        'ide',
        'Claude Code CLI that the claude-cli agent engine runs (rewrites, template migration).',
        'acadus.agents.claudeCli.executablePath',
        { choosesExecutable: true },
      ),
      this.string(
        'claudeCliModel',
        'ide',
        'Model the Claude CLI rewrite backend uses.',
        'acadus.ai.claudeCli.model',
      ),
      this.string(
        'codexExecutablePath',
        'ide',
        'Codex CLI that the codex-cli agent engine runs.',
        'acadus.agents.codex.executablePath',
        { choosesExecutable: true, transform: (value) => (value.trim() === '' ? 'codex' : value) },
      ),
      this.enumeration(
        'latexEngine',
        'ide',
        'LaTeX engine for compiling the manuscript.',
        ['LATEXMK', 'PDFLATEX', 'XELATEX', 'LUALATEX'],
        'acadus.latex.engine',
      ),
      this.integer(
        'executionTimeoutSeconds',
        'ide',
        'Timeout for producer runs and LaTeX compiles.',
        1,
        3600,
        'acadus.execution.timeoutSeconds',
      ),
      this.boolean(
        'autoRegenOnSave',
        'ide',
        'Regenerate stale producers automatically when a file is saved, if their last run was fast.',
        'acadus.autoRegen.onSave',
      ),
      this.integer(
        'autoRegenMaxSeconds',
        'ide',
        'Longest last-run duration a producer may have to be regenerated on save.',
        1,
        300,
        'acadus.autoRegen.maxSeconds',
      ),
      this.enumeration(
        'rulesFindClaims',
        'ide',
        'When a model reads the manuscript for claims that a rule can keep true: on request (Check Text), or automatically after a .tex file is saved.',
        ['ON_REQUEST', 'AUTOMATIC'],
        'acadus.rules.findClaims',
      ),
      this.enumeration(
        'rulesOnBroken',
        'ide',
        'What happens when new values break a claim that a text rule states: only flag it, or also have a model suggest new wording for the person to approve.',
        ['FLAG', 'SUGGEST'],
        'acadus.rules.onBroken',
      ),
      this.boolean(
        'rewriteOnRegenerate',
        'ide',
        'After every regeneration, have a model reread each paragraph that uses a changed value, one call per paragraph. Off by default, since text rules find the claims that need a new wording without a model.',
        'acadus.ai.rewriteOnRegenerate',
      ),
      this.string(
        'agentDefaultEngine',
        'ide',
        'Agent engine that every role without its own engine uses (see the VS Code settings under Acadus > Agents).',
        'acadus.agents.defaultEngine',
        {
          choosesExecutable: true,
          transform: (value) => (value.trim() === '' ? FALLBACK_ENGINE : value),
          oneOf: ['claude-cli', 'codex-cli', 'openai-compatible'],
        },
      ),
      this.string(
        'manuscriptRoot',
        'project',
        "Manuscript folder, relative to the project root, ending in '/'.",
        'acadus.manuscript.root',
        {
          transform: (value) => (value.trim() === '' || value.endsWith('/') ? value : `${value}/`),
        },
      ),
      this.string(
        'latexRootDocument',
        'project',
        'Root .tex document to compile and check; when set and present it wins over detection.',
        'acadus.latex.rootDocument',
      ),
      this.string(
        'generatedValuesPath',
        'project',
        'File Acadus writes propagated values into, relative to the project root. acadus.sty only loads acadus-values.tex by itself; any other path must be \\input in the preamble.',
        'acadus.latex.generatedValuesPath',
      ),
      this.enumeration(
        'latexPdfSync',
        'project',
        'Recompile policy when propagated values change: never, notify, or compile automatically.',
        ['OFF', 'NOTIFY', 'AUTO'],
        'acadus.latex.pdfSync',
      ),
      this.readOnly(
        'paperTemplate',
        'project',
        'string',
        'Venue template of the manuscript. Change it with acadus_prepare_template_migration.',
        () => this.workspace.get(ProjectScaffolderKey).currentTemplateId(),
      ),
      this.readOnly(
        'overleafRemoteUrl',
        'project',
        'string',
        'Overleaf git remote. Set it with acadus_overleaf_connect.',
        () => this.raw('acadus.overleaf.remoteUrl'),
      ),
      this.readOnly(
        'overleafLastSyncedCommit',
        'project',
        'string',
        'Overleaf commit of the last conflict-free sync.',
        () => this.platform.state.get('acadus.overleaf.lastSyncedCommit'),
      ),
      this.integer(
        'overleafAutoPullMinutes',
        'project',
        'Pull from Overleaf every N minutes (0 = off). Takes effect on the next project open.',
        0,
        1440,
        'acadus.overleaf.autoPullMinutes',
      ),
      this.string(
        'zoteroLocalApiBaseUrl',
        'project',
        "Zotero desktop local API (needs 'Allow other applications' in Zotero).",
        'acadus.zotero.localApiBaseUrl',
      ),
      this.string(
        'zoteroAdditionalGroupIds',
        'project',
        'Comma-separated Zotero group ids to browse when auto-discovery misses them.',
        'acadus.zotero.additionalGroupIds',
      ),
      this.string(
        'zoteroBibPath',
        'project',
        ".bib file tracked references are written to, relative to the root document's folder.",
        'acadus.zotero.bibPath',
      ),
      this.string(
        'acadusKbExecutablePath',
        'ide',
        'acadus-kb CLI for the literature knowledge base; a bare name is looked up on PATH and in ~/.local/bin.',
        'acadus.knowledgeBase.executablePath',
        { choosesExecutable: true },
      ),
      this.readOnly(
        'knowledgeBaseBudgetUsd',
        'ide',
        'number',
        'Most a knowledge base sync or add may spend on model calls, in USD. Only the user can change it, in the VS Code settings under Acadus.',
        kbBudget,
      ),
      this.readOnly(
        'knowledgeBaseExternalPath',
        'project',
        'string',
        'Absolute path of a knowledge base outside the project, or empty for the in-project folder. Set it with acadus_kb_link.',
        () => this.raw('acadus.knowledgeBase.externalPath'),
      ),
      this.readOnly(
        'knowledgeBaseConnection',
        'project',
        'string',
        'How the knowledge base is reached: folder, command, or server. Only the user can change it, in the VS Code settings under Acadus.',
        () => this.raw('acadus.knowledgeBase.connection'),
      ),
      this.readOnly(
        'knowledgeBaseServerUrl',
        'project',
        'string',
        "Address of the acadus-kb org server the project signs in to; the access token is in the IDE's password safe and never shown. Only the user can change it, in the VS Code settings under Acadus.",
        () => this.raw('acadus.knowledgeBase.serverUrl'),
      ),
    ];
    const perRole = AgentRole.ALL.flatMap((role): Setting[] => [
      {
        key: `agentEngine.${role}`,
        scope: 'ide',
        type: 'string',
        description: `Agent engine for the ${role} role; blank uses the default engine.`,
        allowed: null,
        choosesExecutable: true,
        get: () => Promise.resolve(agentRoleRows(this.platform.settings)[role]?.engine ?? ''),
        set: (value) => this.setAgentRow(role, { engine: value }),
      },
      {
        key: `agentModel.${role}`,
        scope: 'ide',
        type: 'string',
        description: `Model for the ${role} role; blank uses the engine's own default.`,
        allowed: null,
        choosesExecutable: false,
        get: () => Promise.resolve(agentRoleRows(this.platform.settings)[role]?.model ?? ''),
        set: (value) => this.setAgentRow(role, { model: value }),
      },
    ]);
    return [...base, ...perRole];
  }

  setting(key: string): Setting {
    const found = this.settings.find((s) => s.key === key);
    if (!found) return toolError(`Unknown setting '${key}'. acadus_get_settings lists them.`);
    return found;
  }

  private async info(setting: Setting): Promise<SettingInfo> {
    return {
      key: setting.key,
      scope: setting.scope,
      type: setting.type,
      value: await setting.get(),
      allowedValues: setting.allowed,
      writable: setting.set !== undefined,
      description: setting.description,
    };
  }

  async report(): Promise<SettingsReport> {
    const config = this.workspace.get(AcadusConfigKey);
    const overleafUrl = effectiveOverleafUrl(this.raw('acadus.overleaf.remoteUrl'));
    const credentials = this.workspace.get(OverleafCredentialsKey);
    const settings: SettingInfo[] = [];
    for (const setting of this.settings) settings.push(await this.info(setting));
    return {
      settings,
      effectiveAi: {
        providerOverrideFromConf: await config.aiProviderOverride(),
        httpBaseUrl: await config.resolveHttpBaseUrl(this.raw('acadus.ai.http.baseUrl')),
        httpModel: await config.resolveHttpModel(this.raw('acadus.ai.http.model')),
        claudeCliPath: await config.resolveClaudeCliPath(
          this.raw('acadus.agents.claudeCli.executablePath'),
        ),
        claudeCliModel: await config.resolveClaudeCliModel(this.raw('acadus.ai.claudeCli.model')),
        rewriteContext: await config.aiContext(),
        rewriteBackendAvailable: await this.workspace.get(AiRewriteServiceKey).isAvailable(),
      },
      secretsConfigured: {
        aiApiKey: ((await config.resolveApiKey()) ?? '').trim() !== '',
        overleafToken:
          overleafUrl !== '' && ((await credentials.resolveToken(overleafUrl)) ?? '').trim() !== '',
        overleafAccountToken: ((await credentials.resolveDefaultToken()) ?? '').trim() !== '',
      },
      confFiles: ['.acadus/acadus.conf (project, committed)', '~/.acadus/acadus.conf (user)'],
    };
  }

  async update(key: string, value: string): Promise<SettingInfo> {
    const setting = this.setting(key);
    if (setting.set === undefined) {
      return toolError(`Setting '${key}' is read-only here. ${setting.description}`);
    }
    await setting.set(value.trim());
    if (setting.scope === 'ide') this.workspace.get(AcadusConfigKey).invalidate();
    return { ...(await this.info(setting)), writable: true };
  }

  /**
   * Store a secret, or clear it when `value` is blank. Nothing here returns a secret, and nothing logs one
   * (parity item AGT-28). The reply says "VS Code's secret storage" where Kotlin said "the IDE password safe".
   */
  async setSecret(name: string, value: string): Promise<string> {
    const cleared = value.trim() === '';
    const next = cleared ? null : value;
    switch (name) {
      case 'ai_api_key':
        await this.workspace.get(AcadusConfigKey).storeApiKey(next);
        break;
      case 'overleaf_token': {
        const url = effectiveOverleafUrl(this.raw('acadus.overleaf.remoteUrl'));
        if (url === '') {
          return toolError(
            'No Overleaf remote is connected; call acadus_overleaf_connect, which also takes the token.',
          );
        }
        await this.workspace.get(OverleafCredentialsKey).storeToken(url, next);
        break;
      }
      case 'overleaf_account_token':
        await this.workspace.get(OverleafCredentialsKey).storeDefaultToken(next);
        break;
      default:
        return toolError(
          `Unknown secret '${name}'. Use ai_api_key, overleaf_token or overleaf_account_token.`,
        );
    }
    return cleared ? `Cleared ${name}.` : `Stored ${name} in VS Code's secret storage.`;
  }

  async checkEnvironment(
    includeClaudeCli: boolean,
    includeZotero: boolean,
    operation: Operation = NO_OPERATION,
  ): Promise<EnvironmentReport> {
    const { process, fs, env } = this.platform;
    const engine = this.raw('acadus.latex.engine');
    const toolchain = new LaTeXToolchainCheck(process);
    const thinCopy = new BiberThinCopy({ fs, process, env });
    operation.progress.report({ message: 'Checking LaTeX...' });
    const latex = await toolchain.validate(engine);
    const pathValue = env.getEnv('PATH');
    const biber = await toolchain.validateBibliographyBackend('biber', pathValue, thinCopy);
    const bibtex = await toolchain.validateBibliographyBackend('bibtex', pathValue, thinCopy);

    let claudeCli: CheckResult | null = null;
    if (includeClaudeCli) {
      operation.progress.report({ message: 'Checking the Claude CLI...' });
      const config = this.workspace.get(AcadusConfigKey);
      const path = await config.resolveClaudeCliPath(
        this.raw('acadus.agents.claudeCli.executablePath'),
      );
      const status = await this.workspace
        .get(AgentEngineRegistryKey)
        .check('claude-cli', path, operation);
      claudeCli = { ok: status.available, detail: status.detail };
    }
    let zotero: CheckResult | null = null;
    if (includeZotero) {
      operation.progress.report({ message: 'Checking Zotero...' });
      const result = await this.workspace.get(ZoteroAdapterKey).testConnection();
      zotero = { ok: result.connected, detail: result.detail };
    }
    return {
      latexEngine: wireName(engine),
      latex: { ok: latex.found, detail: latex.detail },
      latexInstallUrl: latex.found ? null : latexInstallUrl(env.platform),
      biber: { ok: biber.found, detail: biber.detail },
      bibtex: { ok: bibtex.found, detail: bibtex.detail },
      aiBackend: wireName(this.raw('acadus.ai.backend')),
      rewriteBackendAvailable: await this.workspace.get(AiRewriteServiceKey).isAvailable(),
      claudeCli,
      overleafConnected: this.workspace.get(OverleafSyncServiceKey).isConfigured(),
      zotero,
    };
  }
}
