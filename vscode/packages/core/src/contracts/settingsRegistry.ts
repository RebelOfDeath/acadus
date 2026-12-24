import { AgentRole } from '../model/agents';

/**
 * VS Code setting scopes (`contributes.configuration[].scope`):
 *
 * - `application`: user settings only.
 * - `machine`: user or remote settings only, never the workspace.
 * - `machine-overridable`: like `machine`, and a workspace or folder may override it.
 * - `resource`: user, workspace and folder settings (multi-root aware).
 */
export type SettingScope = 'application' | 'machine' | 'machine-overridable' | 'resource';

/** How the Kotlin plugin stored or exposed a setting. Documentation for the port and input for the MCP settings tools. */
export interface SettingOrigin {
  /** Field of the Kotlin `State` class, for example `AcadusSettings.claudeCliExecutablePath`. */
  readonly kotlin: string;
  /** The key the `acadus_get_settings` and `acadus_update_setting` MCP tools use (they keep their Kotlin names). */
  readonly mcpKey?: string;
  /** `ide` settings map to user settings, `project` ones to folder settings. */
  readonly mcpScope?: 'ide' | 'project';
  /** Whether an agent may write it through `acadus_update_setting`. */
  readonly mcpWritable?: boolean;
  /** Changing it decides which program Acadus later runs, so the user confirms an agent's change. */
  readonly choosesExecutable?: boolean;
}

export type SettingType = 'string' | 'integer' | 'number' | 'boolean' | 'object';

/** One setting: its type, default, scope and documentation. `T` is the type of its value. */
export interface SettingDef<T> {
  readonly type: SettingType;
  readonly default: T;
  readonly scope: SettingScope;
  /** Listed in `capabilities.untrustedWorkspaces.restrictedConfigurations`: ignored until the workspace is trusted. */
  readonly restricted: boolean;
  /** Markdown text of the setting's description. */
  readonly description: string;
  readonly enum?: readonly string[];
  readonly enumDescriptions?: readonly string[];
  readonly minimum?: number;
  readonly maximum?: number;
  readonly exclusiveMinimum?: number;
  /** Extra JSON Schema merged into the contributed property (used by the roles object). */
  readonly schema?: Readonly<Record<string, unknown>>;
  readonly origin: SettingOrigin;
  /** Phantom field that carries `T` for type inference. Never set. */
  readonly __value?: T;
}

interface Common {
  scope: SettingScope;
  restricted?: boolean;
  description: string;
  origin: SettingOrigin;
}

function text(o: Common & { default: string }): SettingDef<string> {
  return { type: 'string', restricted: false, ...o };
}
function oneOf<const V extends string>(
  o: Common & { values: readonly V[]; default: V; enumDescriptions?: readonly string[] },
): SettingDef<V> {
  const { values, ...rest } = o;
  return { type: 'string', restricted: false, enum: values, ...rest };
}
function integer(
  o: Common & { default: number; minimum?: number; maximum?: number },
): SettingDef<number> {
  return { type: 'integer', restricted: false, ...o };
}
function amount(o: Common & { default: number; exclusiveMinimum: number }): SettingDef<number> {
  return { type: 'number', restricted: false, ...o };
}
function flag(o: Common & { default: boolean }): SettingDef<boolean> {
  return { type: 'boolean', restricted: false, ...o };
}

/** The value of `acadus.agents.roles`: engine and model per role. A missing or blank field means "not chosen". */
export type AgentRoleSettings = Readonly<Record<string, { engine?: string; model?: string }>>;

function roles(o: Common): SettingDef<AgentRoleSettings> {
  const role = {
    type: 'object',
    properties: { engine: { type: 'string' }, model: { type: 'string' } },
    additionalProperties: false,
  };
  return {
    type: 'object',
    restricted: false,
    default: {},
    schema: {
      properties: Object.fromEntries(AgentRole.ALL.map((name) => [name, role])),
      additionalProperties: false,
    },
    ...o,
  };
}

function defineSettings<const R extends Record<`acadus.${string}`, SettingDef<unknown>>>(r: R): R {
  return r;
}

/**
 * Every user-facing Acadus setting, with type, default, scope and description. This is the single source of
 * the extension's `contributes.configuration` (see {@link toConfigurationProperties}), of the typed
 * `Settings` interface, and of the MCP settings tools' key map.
 *
 * Built from the Kotlin `State` classes and `tools/parity/settings.md`. Deviations from that file:
 *
 * - Executable paths of `claude`, `codex`, `acadus-kb` and the citation check use scope
 *   `machine-overridable` (decision L7), where the draft table in settings.md says `machine`.
 * - `acadus.ai.http.baseUrl` and `.model` default to the empty string, as in the Kotlin `State`.
 * - No setting exists for `latexmk` or `synctex` paths: the Kotlin plugin has none. Decision L7 lists them
 *   among the restricted executables; add them here when a workstream needs them.
 * - `compileAfterPropagate`, `seededFromAppSettings`, `texifySuggestionDismissed` and `JETBRAINS_AI` are
 *   dropped (decision L12, SET-03).
 */
export const SETTINGS = defineSettings({
  'acadus.execution.timeoutSeconds': integer({
    default: 300,
    minimum: 1,
    maximum: 3600,
    scope: 'application',
    description:
      'Longest a producer run, smoke run or LaTeX compile may take, in seconds. For acadus-exp it applies to runs on a target that runs on this machine.',
    origin: {
      kotlin: 'AcadusSettings.executionTimeoutSeconds',
      mcpKey: 'executionTimeoutSeconds',
      mcpScope: 'ide',
      mcpWritable: true,
    },
  }),
  'acadus.autoRegen.onSave': flag({
    default: false,
    scope: 'application',
    description: 'Regenerate fast producers when their inputs are saved.',
    origin: {
      kotlin: 'AcadusSettings.autoRegenOnSave',
      mcpKey: 'autoRegenOnSave',
      mcpScope: 'ide',
      mcpWritable: true,
    },
  }),
  'acadus.autoRegen.maxSeconds': integer({
    default: 30,
    minimum: 1,
    maximum: 300,
    scope: 'application',
    description: 'Only auto-regenerate producers whose last run took at most this many seconds.',
    origin: {
      kotlin: 'AcadusSettings.autoRegenMaxSeconds',
      mcpKey: 'autoRegenMaxSeconds',
      mcpScope: 'ide',
      mcpWritable: true,
    },
  }),
  'acadus.runner.default': oneOf({
    values: ['acadus-exp', 'built-in'],
    default: 'acadus-exp',
    scope: 'application',
    description: 'The runner of every workspace that does not choose its own.',
    origin: { kotlin: 'AcadusRunnerDefaults.runner' },
  }),
  'acadus.runner.kind': oneOf({
    values: ['', 'acadus-exp', 'built-in'],
    enumDescriptions: [
      'Use the default runner',
      'Run producers through acadus-exp',
      'Run Python scripts on this machine with the built-in runner',
    ],
    default: '',
    scope: 'resource',
    description: 'The runner for this workspace. Nothing switches it automatically.',
    origin: { kotlin: 'AcadusRunnerSettings.runner' },
  }),
  'acadus.runner.acadusExpExecutable': text({
    default: '',
    scope: 'machine-overridable',
    restricted: true,
    description:
      "A path or a bare name. Empty looks on PATH, in `~/.local/bin` and in the project's `.venv/bin`.",
    origin: {
      kotlin: 'AcadusRunnerSettings.acadusExpExecutablePath',
      choosesExecutable: true,
    },
  }),
  'acadus.ai.backend': oneOf({
    values: ['claude-cli', 'http', 'none'],
    default: 'claude-cli',
    scope: 'application',
    description:
      'Backend that proposes prose rewrites. A `provider` in `.acadus/acadus.conf` wins over this setting.',
    origin: {
      kotlin: 'AcadusSettings.aiBackend',
      mcpKey: 'aiBackend',
      mcpScope: 'ide',
      mcpWritable: true,
    },
  }),
  'acadus.ai.http.baseUrl': text({
    default: '',
    scope: 'application',
    description:
      'Base URL of an OpenAI-compatible endpoint, for example `https://openrouter.ai/api/v1`.',
    origin: {
      kotlin: 'AcadusSettings.httpEndpointBaseUrl',
      mcpKey: 'httpEndpointBaseUrl',
      mcpScope: 'ide',
      mcpWritable: true,
    },
  }),
  'acadus.ai.http.model': text({
    default: '',
    scope: 'application',
    description: 'Model id for the HTTP backend, for example `openai/gpt-4o-mini`.',
    origin: {
      kotlin: 'AcadusSettings.httpModelName',
      mcpKey: 'httpModelName',
      mcpScope: 'ide',
      mcpWritable: true,
    },
  }),
  'acadus.ai.claudeCli.model': text({
    default: 'claude-sonnet-5',
    scope: 'application',
    description: 'Model alias or id passed to `claude --model`.',
    origin: {
      kotlin: 'AcadusSettings.claudeCliModel',
      mcpKey: 'claudeCliModel',
      mcpScope: 'ide',
      mcpWritable: true,
    },
  }),
  'acadus.ai.rewriteOnRegenerate': flag({
    default: false,
    scope: 'application',
    description:
      'After every regeneration, have a model reread each paragraph that uses a changed value, one call per paragraph. Text rules find the claims that need a new wording without a model.',
    origin: {
      kotlin: 'AcadusSettings.rewriteOnRegenerate',
      mcpKey: 'rewriteOnRegenerate',
      mcpScope: 'ide',
      mcpWritable: true,
    },
  }),
  'acadus.rules.findClaims': oneOf({
    values: ['on-request', 'automatic'],
    default: 'on-request',
    enumDescriptions: [
      'A model reads the text only when you run Check Text.',
      'A model also reads the paragraphs of a `.tex` file that changed each time you save it.',
    ],
    scope: 'application',
    description:
      'When a model looks for claims in the text that a rule can keep true. You approve each proposed rule either way.',
    origin: {
      kotlin: 'AcadusSettings.rulesFindClaims',
      mcpKey: 'rulesFindClaims',
      mcpScope: 'ide',
      mcpWritable: true,
    },
  }),
  'acadus.rules.onBroken': oneOf({
    values: ['flag', 'suggest'],
    default: 'flag',
    enumDescriptions: [
      'Show the claims that no longer hold. No model is called.',
      'Also have a model suggest new wording for each of them, which you approve or reject.',
    ],
    scope: 'application',
    description: 'What happens after a run when new values break a claim that a text rule states.',
    origin: {
      kotlin: 'AcadusSettings.rulesOnBroken',
      mcpKey: 'rulesOnBroken',
      mcpScope: 'ide',
      mcpWritable: true,
    },
  }),
  'acadus.agents.defaultEngine': oneOf({
    values: ['claude-cli', 'codex-cli', 'openai-compatible'],
    default: 'claude-cli',
    scope: 'application',
    description: 'The engine of every role that names none. Nothing switches engine automatically.',
    origin: {
      kotlin: 'AcadusSettings.agentDefaultEngine',
      mcpKey: 'agentDefaultEngine',
      mcpScope: 'ide',
      mcpWritable: true,
      choosesExecutable: true,
    },
  }),
  'acadus.agents.roles': roles({
    scope: 'application',
    description:
      "The engine and model per role. Blank means the default engine and the engine's own model.",
    origin: {
      kotlin: 'AcadusSettings.agentRoles',
      mcpKey: 'agentEngine.<role> and agentModel.<role>',
      mcpScope: 'ide',
      mcpWritable: true,
      choosesExecutable: true,
    },
  }),
  'acadus.agents.claudeCli.executablePath': text({
    default: 'claude',
    scope: 'machine-overridable',
    restricted: true,
    description: 'Path to the `claude` program, or `claude` to find it on PATH.',
    origin: {
      kotlin: 'AcadusSettings.claudeCliExecutablePath',
      mcpKey: 'claudeCliExecutablePath',
      mcpScope: 'ide',
      mcpWritable: true,
      choosesExecutable: true,
    },
  }),
  'acadus.agents.codex.executablePath': text({
    default: 'codex',
    scope: 'machine-overridable',
    restricted: true,
    description: 'Path to the `codex` program, or `codex` to find it on PATH.',
    origin: {
      kotlin: 'AcadusSettings.codexExecutablePath',
      mcpKey: 'codexExecutablePath',
      mcpScope: 'ide',
      mcpWritable: true,
      choosesExecutable: true,
    },
  }),
  'acadus.implementation.worktreeRoot': text({
    default: '',
    scope: 'machine-overridable',
    restricted: true,
    description:
      'Where each implement job gets its git worktree, outside the project. Empty means `<project parent>/.acadus-worktrees/<project>/`.',
    origin: { kotlin: 'AcadusProjectSettings.implementationWorktreeRoot' },
  }),
  'acadus.implementation.timeoutMinutes': integer({
    default: 60,
    minimum: 1,
    maximum: 1440,
    scope: 'application',
    description: 'How long an implement job may run before it is stopped and recorded as failed.',
    origin: { kotlin: 'AcadusSettings.implementTimeoutMinutes' },
  }),
  'acadus.implementation.maxCostUsd': amount({
    default: 10,
    exclusiveMinimum: 0,
    scope: 'application',
    description: 'Cost cap passed to engines that can enforce one.',
    origin: { kotlin: 'AcadusSettings.implementMaxCostUsd' },
  }),
  'acadus.implementation.mcp.ide': flag({
    default: true,
    scope: 'application',
    description:
      "Give the implementing agent the extension's Acadus tools (when its MCP server is running).",
    origin: { kotlin: 'AcadusSettings.implementMcpIde' },
  }),
  'acadus.implementation.mcp.kb': flag({
    default: true,
    scope: 'application',
    description: 'Give the implementing agent acadus-kb in read-only mode.',
    origin: { kotlin: 'AcadusSettings.implementMcpKb' },
  }),
  'acadus.implementation.mcp.exp': flag({
    default: true,
    scope: 'application',
    description: 'Give the implementing agent acadus-exp, to run the smoke configuration.',
    origin: { kotlin: 'AcadusSettings.implementMcpExp' },
  }),
  'acadus.manuscript.root': text({
    default: 'paper/',
    scope: 'resource',
    description: 'Folder holding the manuscript, relative to the project root.',
    origin: {
      kotlin: 'AcadusProjectSettings.manuscriptRoot',
      mcpKey: 'manuscriptRoot',
      mcpScope: 'project',
      mcpWritable: true,
    },
  }),
  'acadus.latex.engine': oneOf({
    values: ['latexmk', 'pdflatex', 'xelatex', 'lualatex'],
    default: 'latexmk',
    scope: 'application',
    description: 'LaTeX engine for compiling the manuscript.',
    origin: {
      kotlin: 'AcadusSettings.latexEngine',
      mcpKey: 'latexEngine',
      mcpScope: 'ide',
      mcpWritable: true,
    },
  }),
  'acadus.latex.rootDocument': text({
    default: '',
    scope: 'resource',
    description:
      'Project-relative root `.tex` file. Empty means detection (`% !TEX root`, then `\\documentclass`).',
    origin: {
      kotlin: 'AcadusProjectSettings.latexRootDocument',
      mcpKey: 'latexRootDocument',
      mcpScope: 'project',
      mcpWritable: true,
    },
  }),
  'acadus.latex.generatedValuesPath': text({
    default: 'acadus-values.tex',
    scope: 'resource',
    description:
      'Project-relative path of the generated values file. `acadus.sty` loads only `acadus-values.tex`; any other path needs `\\input{...}` in the preamble.',
    origin: {
      kotlin: 'AcadusProjectSettings.generatedValuesPath',
      mcpKey: 'generatedValuesPath',
      mcpScope: 'project',
      mcpWritable: true,
    },
  }),
  'acadus.latex.pdfSync': oneOf({
    values: ['off', 'notify', 'auto'],
    enumDescriptions: ['Never', 'Show a notification', 'Compile automatically'],
    default: 'notify',
    scope: 'resource',
    description: 'What happens to the PDF when propagated values change.',
    origin: {
      kotlin: 'AcadusProjectSettings.latexPdfSync',
      mcpKey: 'latexPdfSync',
      mcpScope: 'project',
      mcpWritable: true,
    },
  }),
  'acadus.overleaf.remoteUrl': text({
    default: '',
    scope: 'resource',
    description:
      'Git URL of the connected Overleaf project. Set by Connect to Overleaf. The token is in the secret store.',
    origin: {
      kotlin: 'AcadusProjectSettings.overleafRemoteUrl',
      mcpKey: 'overleafRemoteUrl',
      mcpScope: 'project',
      mcpWritable: false,
    },
  }),
  'acadus.overleaf.autoPullMinutes': integer({
    default: 0,
    minimum: 0,
    maximum: 1440,
    scope: 'resource',
    description: 'Pull from Overleaf every N minutes. 0 means manual only.',
    origin: {
      kotlin: 'AcadusProjectSettings.overleafAutoPullMinutes',
      mcpKey: 'overleafAutoPullMinutes',
      mcpScope: 'project',
      mcpWritable: true,
    },
  }),
  'acadus.zotero.localApiBaseUrl': text({
    default: 'http://127.0.0.1:23119',
    scope: 'resource',
    description:
      'Local API of the Zotero desktop client (needs Settings > Advanced > Allow other applications).',
    origin: {
      kotlin: 'AcadusProjectSettings.zoteroLocalApiBaseUrl',
      mcpKey: 'zoteroLocalApiBaseUrl',
      mcpScope: 'project',
      mcpWritable: true,
    },
  }),
  'acadus.zotero.additionalGroupIds': text({
    default: '',
    scope: 'resource',
    description: 'Comma-separated group ids, only for a group that does not show up on its own.',
    origin: {
      kotlin: 'AcadusProjectSettings.zoteroAdditionalGroupIds',
      mcpKey: 'zoteroAdditionalGroupIds',
      mcpScope: 'project',
      mcpWritable: true,
    },
  }),
  'acadus.zotero.bibPath': text({
    default: 'references.bib',
    scope: 'resource',
    description:
      "The `.bib` file tracked references are written to, relative to the root document's folder.",
    origin: {
      kotlin: 'AcadusProjectSettings.zoteroBibPath',
      mcpKey: 'zoteroBibPath',
      mcpScope: 'project',
      mcpWritable: true,
    },
  }),
  'acadus.knowledgeBase.executablePath': text({
    default: 'acadus-kb',
    scope: 'machine-overridable',
    restricted: true,
    description: 'The acadus-kb CLI. A bare name is looked up on PATH and in `~/.local/bin`.',
    origin: {
      kotlin: 'AcadusSettings.acadusKbExecutablePath',
      mcpKey: 'acadusKbExecutablePath',
      mcpScope: 'ide',
      mcpWritable: true,
      choosesExecutable: true,
    },
  }),
  'acadus.knowledgeBase.budgetUsd': amount({
    default: 5,
    exclusiveMinimum: 0,
    scope: 'application',
    description:
      'Most one knowledge base sync or add may spend on model calls, in USD. Agents can lower it for a run, never raise it.',
    origin: {
      kotlin: 'AcadusSettings.knowledgeBaseBudgetUsd',
      mcpKey: 'knowledgeBaseBudgetUsd',
      mcpScope: 'ide',
      mcpWritable: false,
    },
  }),
  'acadus.knowledgeBase.connection': oneOf({
    values: ['folder', 'command', 'server'],
    default: 'folder',
    scope: 'resource',
    description: 'How this workspace reaches its knowledge base.',
    origin: {
      kotlin: 'AcadusProjectSettings.knowledgeBaseConnection',
      mcpKey: 'knowledgeBaseConnection',
      mcpScope: 'project',
      mcpWritable: false,
    },
  }),
  'acadus.knowledgeBase.externalPath': text({
    default: '',
    scope: 'machine-overridable',
    description: 'Absolute path of a knowledge base outside the project, for you only.',
    origin: {
      kotlin: 'AcadusProjectSettings.knowledgeBaseExternalPath',
      mcpKey: 'knowledgeBaseExternalPath',
      mcpScope: 'project',
      mcpWritable: false,
    },
  }),
  'acadus.knowledgeBase.command': text({
    default: '',
    scope: 'machine-overridable',
    restricted: true,
    description:
      'Command connection: the program and arguments that run a command there, such as `docker exec -i NAME`. No shell runs it.',
    origin: { kotlin: 'AcadusProjectSettings.knowledgeBaseCommand' },
  }),
  'acadus.knowledgeBase.remoteRoot': text({
    default: '',
    scope: 'resource',
    description: 'Command connection: the knowledge base folder as that command sees it.',
    origin: { kotlin: 'AcadusProjectSettings.knowledgeBaseRemoteRoot' },
  }),
  'acadus.knowledgeBase.serverUrl': text({
    default: '',
    scope: 'resource',
    description:
      'An acadus-kb org server such as `https://kb.example.org`. Plain `http` only for `localhost`.',
    origin: {
      kotlin: 'AcadusProjectSettings.knowledgeBaseServerUrl',
      mcpKey: 'knowledgeBaseServerUrl',
      mcpScope: 'project',
      mcpWritable: false,
    },
  }),
  'acadus.knowledgeBase.serverSlug': text({
    default: '',
    scope: 'resource',
    description:
      "Server connection: the knowledge base's slug, the last part of `<server>/kb/<slug>`.",
    origin: { kotlin: 'AcadusProjectSettings.knowledgeBaseServerSlug' },
  }),
  'acadus.mcp.braveMode': flag({
    default: false,
    scope: 'machine',
    description:
      'Run Acadus agent tools that execute code or publish without asking first. Only your user settings count: a value in `.vscode/settings.json` is ignored.',
    origin: {
      kotlin:
        'McpServerSettings.enableBraveMode (the MCP Server plugin of the IDE; parity item AGT-25)',
    },
  }),
  'acadus.languages.mPreference': oneOf({
    values: ['matlab', 'octave'],
    enumDescriptions: [
      'Register `.m` scripts as MATLAB producers',
      'Register `.m` scripts as GNU Octave producers',
    ],
    default: 'matlab',
    scope: 'resource',
    description:
      'The run kind Register Producer writes for a `.m` script. MATLAB and Octave share the extension.',
    origin: { kotlin: 'AcadusProjectSettings.languagesMPreference' },
  }),
});

/** A setting key such as `acadus.latex.engine`. */
export type SettingKey = keyof typeof SETTINGS;

/** The type of the value of setting `K`. */
export type SettingValue<K extends SettingKey> =
  (typeof SETTINGS)[K] extends SettingDef<infer T> ? T : never;

/** All keys, in the order of the registry. */
export const SETTING_KEYS: readonly SettingKey[] = Object.keys(SETTINGS) as SettingKey[];

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}

/** The definition of `key` as a plain {@link SettingDef} (the registry's literal types widened). */
export function settingDef<K extends SettingKey>(key: K): SettingDef<SettingValue<K>> {
  return SETTINGS[key] as unknown as SettingDef<SettingValue<K>>;
}

/** Keys whose scope forbids a workspace value (`application` and `machine`). */
export function isUserOnly(key: SettingKey): boolean {
  const scope = SETTINGS[key].scope;
  return scope === 'application' || scope === 'machine';
}

/**
 * The reason `value` is not a valid value of setting `key`, or `undefined` when it is. Checks the type,
 * the enum, the range, and the shape of the roles object, the way the settings editor would.
 */
export function validateSettingValue(key: SettingKey, value: unknown): string | undefined {
  const def = SETTINGS[key] as SettingDef<unknown>;
  const fail = (what: string) => `${key} ${what}`;
  switch (def.type) {
    case 'string':
      if (typeof value !== 'string') return fail('must be a string');
      if (def.enum && !def.enum.includes(value))
        return fail(`must be one of ${def.enum.join(', ')}`);
      return undefined;
    case 'boolean':
      return typeof value === 'boolean' ? undefined : fail('must be true or false');
    case 'integer':
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return fail('must be a number');
      if (def.type === 'integer' && !Number.isInteger(value)) return fail('must be an integer');
      if (def.minimum !== undefined && value < def.minimum)
        return fail(`must be at least ${def.minimum}`);
      if (def.maximum !== undefined && value > def.maximum)
        return fail(`must be at most ${def.maximum}`);
      if (def.exclusiveMinimum !== undefined && value <= def.exclusiveMinimum) {
        return fail(`must be above ${def.exclusiveMinimum}`);
      }
      return undefined;
    }
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return fail('must be an object');
      }
      for (const [role, entry] of Object.entries(value as Record<string, unknown>)) {
        if (!(AgentRole.ALL as readonly string[]).includes(role))
          return fail(`has an unknown role "${role}"`);
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
          return fail(`role "${role}" must be an object`);
        }
        for (const [field, fieldValue] of Object.entries(entry as Record<string, unknown>)) {
          if (field !== 'engine' && field !== 'model')
            return fail(`role "${role}" has an unknown field "${field}"`);
          if (typeof fieldValue !== 'string')
            return fail(`role "${role}" field "${field}" must be a string`);
        }
      }
      return undefined;
    }
  }
}

/**
 * `raw` when it is valid for `key`, else the default. This is what `Settings.get` does with a value a
 * user typed into settings JSON, which the editor does not always validate.
 */
export function coerceSettingValue<K extends SettingKey>(key: K, raw: unknown): SettingValue<K> {
  if (raw !== undefined && validateSettingValue(key, raw) === undefined)
    return raw as SettingValue<K>;
  return settingDef(key).default;
}

/**
 * The `properties` object for `contributes.configuration` in the extension's package.json, generated from
 * {@link SETTINGS}. The `scope`, `markdownDescription`, `default`, range and enum fields are the ones the
 * settings editor reads.
 */
export function toConfigurationProperties(
  settings: Readonly<Record<string, SettingDef<unknown>>> = SETTINGS,
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [key, def] of Object.entries(settings)) {
    const property: Record<string, unknown> = { type: def.type, default: def.default };
    if (def.enum) property['enum'] = def.enum;
    if (def.enumDescriptions) property['enumDescriptions'] = def.enumDescriptions;
    if (def.minimum !== undefined) property['minimum'] = def.minimum;
    if (def.maximum !== undefined) property['maximum'] = def.maximum;
    if (def.exclusiveMinimum !== undefined) property['exclusiveMinimum'] = def.exclusiveMinimum;
    property['scope'] = def.scope;
    Object.assign(property, def.schema);
    property['markdownDescription'] = def.description;
    out[key] = property;
  }
  return out;
}

/** The keys for `capabilities.untrustedWorkspaces.restrictedConfigurations`. */
export function restrictedConfigurationKeys(
  settings: Readonly<Record<string, SettingDef<unknown>>> = SETTINGS,
): string[] {
  return Object.entries(settings as Record<string, SettingDef<unknown>>)
    .filter(([, def]) => def.restricted)
    .map(([key]) => key);
}
