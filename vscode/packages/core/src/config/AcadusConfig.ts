import path from 'node:path';
import { type AcadusWorkspace, type Disposable, SecretKeys, serviceKey } from '../contracts';
import type { ConfigDocument, ConfigReader } from './ConfigReader';
import { HoconConfigReader } from './HoconConfigReader';

/** A problem with the config files that the user should see. */
export interface ConfigWarning {
  kind: 'api-key-in-project-file';
  title: string;
  message: string;
}

/**
 * The layered HOCON configuration of a project. Kotlin: `AcadusConfig`.
 *
 * Precedence, highest first: `.acadus/acadus.conf` (committed, no secrets), `~/.acadus/acadus.conf`
 * (the user's machine), the bundled `reference.conf`. A file that fails to parse counts as empty and
 * says nothing. The key `acadus.ai.http.api-key` is dropped from the project file, which lives in git.
 * Every read looks at the modification times of the two files and rebuilds when either changed.
 */
export interface AcadusConfig {
  /** `acadus.ai.provider` of the full configuration (`http` when no file sets it). */
  aiProvider(): Promise<string>;
  /** `null` unless one of the two config files sets `acadus.ai.provider`. */
  aiProviderOverride(): Promise<string | null>;
  aiTemperature(): Promise<number>;
  aiMaxTokens(): Promise<number>;
  aiRequestTimeoutSeconds(): Promise<number>;
  aiClaudeCliTimeoutSeconds(): Promise<number>;
  /** The engine or model (`field`) a config file sets for `acadus.agents.roles.<role>`, or `null`. */
  agentRoleOverride(role: string, field: 'engine' | 'model'): Promise<string | null>;
  /** `acadus.agents.default-engine` from a config file, or `null`. */
  agentDefaultEngineOverride(): Promise<string | null>;
  /** An explicit non-blank value in a config file, else the setting, else `reference.conf`, else empty. */
  resolveHttpBaseUrl(settingsValue: string): Promise<string>;
  resolveHttpModel(settingsValue: string): Promise<string>;
  resolveClaudeCliPath(settingsValue: string): Promise<string>;
  resolveClaudeCliModel(settingsValue: string): Promise<string>;
  /** Project-relative folder of the knowledge base. Blank reads as `literature`. */
  knowledgeBasePath(): Promise<string>;
  /** `sentence` (default) or `paragraph`. */
  aiContext(): Promise<string>;
  /**
   * The API key: `ACADUS_API_KEY`, `OPENAI_API_KEY`, `acadus.ai.http.api-key` in the user's file,
   * then the stored secret. Never read from the project file.
   */
  resolveApiKey(): Promise<string | null>;
  /** Store the key in the secret store; null or blank deletes it. */
  storeApiKey(key: string | null | undefined): Promise<void>;
  /** The warnings of the latest build (an api-key in the project file). */
  warnings(): Promise<readonly ConfigWarning[]>;
  /** Forget the cached configuration. The next read rebuilds it. */
  invalidate(): void;
  /** Absolute path of the project file, whether or not it exists. */
  projectConfPath(): string;
  /** Absolute path of the user's file. */
  userConfPath(): string;
}

export const AcadusConfigKey = serviceKey<AcadusConfig>('acadus.config');

export const API_KEY_PATH = 'acadus.ai.http.api-key';
export const API_KEY_WARNING_TITLE = 'Acadus: api-key found in .acadus/acadus.conf';
export const API_KEY_WARNING_MESSAGE =
  'Move the api-key to ~/.acadus/acadus.conf or use the ACADUS_API_KEY environment variable. The project file is committed to git.';

/** The layers of one build. */
export interface BuiltConfig {
  /** `project.withFallback(user).withFallback(reference).resolve()`, or the error `resolve` threw. */
  full: ConfigDocument | Error;
  /** `project.withFallback(user)`: what a file sets explicitly. Not resolved. */
  override: ConfigDocument;
  /** Layers that failed to parse (and so count as empty), by name. */
  failedLayers: ('reference' | 'user' | 'project')[];
  /** The project layer set the api-key and it was dropped. */
  apiKeyRemoved: boolean;
}

export interface LayerSources {
  reference: { text: string; baseDir?: string } | null;
  user: { text: string; baseDir?: string } | null;
  project: { text: string; baseDir?: string } | null;
}

/**
 * Build the configuration from the text of the layers, the way `AcadusConfig.buildConfig` does. Shared by
 * {@link AcadusConfigImpl} and the Typesafe comparison tests.
 */
export async function buildLayeredConfig(
  reader: ConfigReader,
  sources: LayerSources,
  options: {
    readFile?: (absolutePath: string) => Promise<string>;
    env?: Readonly<Record<string, string | undefined>>;
  } = {},
): Promise<BuiltConfig> {
  const failedLayers: BuiltConfig['failedLayers'] = [];
  const parse = async (
    layer: 'reference' | 'user' | 'project',
    source: LayerSources['reference'],
  ): Promise<ConfigDocument> => {
    if (source === null) return reader.empty({ env: options.env });
    try {
      return await reader.parseLayer(source.text, {
        baseDir: source.baseDir,
        readFile: options.readFile,
        env: options.env,
        originDescription: layer,
      });
    } catch {
      failedLayers.push(layer);
      return reader.empty({ env: options.env });
    }
  };
  const reference = await parse('reference', sources.reference);
  const user = await parse('user', sources.user);
  let project = await parse('project', sources.project);
  let apiKeyRemoved = false;
  // Hard rule: the key never comes from the project file, so it cannot end up in git.
  if (project.has(API_KEY_PATH)) {
    apiKeyRemoved = true;
    project = project.withoutPath(API_KEY_PATH);
  }
  const override = project.withFallback(user);
  let full: ConfigDocument | Error;
  try {
    full = override.withFallback(reference).resolve();
  } catch (error) {
    full = error instanceof Error ? error : new Error(String(error));
  }
  return { full, override, failedLayers, apiKeyRemoved };
}

interface Cached {
  built: BuiltConfig;
  projectMtime: number;
  userMtime: number;
}

function blankToNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** Implements {@link AcadusConfig} over the workspace's file system, environment and secret store. */
export class AcadusConfigImpl implements AcadusConfig, Disposable {
  private cache: Cached | null = null;
  private building: Promise<Cached> | null = null;
  private referenceText: Promise<string> | null = null;
  private readonly subscription: Disposable;

  constructor(
    private readonly workspace: AcadusWorkspace,
    private readonly reader: ConfigReader = new HoconConfigReader(),
  ) {
    this.subscription = workspace.platform.events.on('configChanged', () => this.invalidate());
  }

  dispose(): void {
    this.subscription.dispose();
  }

  projectConfPath(): string {
    return this.workspace.resolve('.acadus', 'acadus.conf');
  }

  userConfPath(): string {
    return path.join(this.workspace.platform.env.homeDir, '.acadus', 'acadus.conf');
  }

  invalidate(): void {
    this.cache = null;
    this.building = null;
  }

  private async mtime(file: string): Promise<number> {
    try {
      return (await this.workspace.platform.fs.stat(file))?.mtimeMs ?? 0;
    } catch {
      return 0;
    }
  }

  private async readLayer(file: string): Promise<{ text: string; baseDir: string } | null> {
    try {
      const text = await this.workspace.platform.fs.readText(file);
      return { text, baseDir: path.dirname(file) };
    } catch {
      // A file we cannot read counts as absent.
      return null;
    }
  }

  private async current(): Promise<BuiltConfig> {
    const projectFile = this.projectConfPath();
    const userFile = this.userConfPath();
    const [projectMtime, userMtime] = await Promise.all([
      this.mtime(projectFile),
      this.mtime(userFile),
    ]);
    const cached = this.cache;
    if (cached && cached.projectMtime === projectMtime && cached.userMtime === userMtime) {
      return cached.built;
    }
    const pending =
      this.building ?? (this.building = this.build(projectFile, userFile, projectMtime, userMtime));
    try {
      const fresh = await pending;
      // Another read may have been invalidated while we built; keep the result only if nothing newer ran.
      if (this.building === pending) this.cache = fresh;
      return fresh.built;
    } finally {
      if (this.building === pending) this.building = null;
    }
  }

  private async build(
    projectFile: string,
    userFile: string,
    projectMtime: number,
    userMtime: number,
  ): Promise<Cached> {
    const { fs, resources, env } = this.workspace.platform;
    this.referenceText ??= resources.readText('reference.conf');
    this.referenceText.catch(() => {
      this.referenceText = null; // try again on the next read
    });
    const [referenceText, user, project] = await Promise.all([
      this.referenceText,
      userMtime === 0 ? null : this.readLayer(userFile),
      projectMtime === 0 ? null : this.readLayer(projectFile),
    ]);
    const built = await buildLayeredConfig(
      this.reader,
      { reference: { text: referenceText }, user, project },
      { readFile: (file) => fs.readText(file), env: env.env },
    );
    if (built.apiKeyRemoved) this.warnApiKeyInProjectFile();
    return { built, projectMtime, userMtime };
  }

  private warnApiKeyInProjectFile(): void {
    // Not awaited: an ignored notification can stay open for good.
    void this.workspace.platform.prompts
      .notify({ level: 'warning', message: API_KEY_WARNING_TITLE, detail: API_KEY_WARNING_MESSAGE })
      .catch(() => undefined);
  }

  async warnings(): Promise<readonly ConfigWarning[]> {
    const { apiKeyRemoved } = await this.current();
    return apiKeyRemoved
      ? [
          {
            kind: 'api-key-in-project-file',
            title: API_KEY_WARNING_TITLE,
            message: API_KEY_WARNING_MESSAGE,
          },
        ]
      : [];
  }

  /** The resolved configuration. Throws what `resolve` threw (a required substitution without a value). */
  private async full(): Promise<ConfigDocument> {
    const { full } = await this.current();
    if (full instanceof Error) throw full;
    return full;
  }

  private async overrideView(): Promise<ConfigDocument> {
    return (await this.current()).override;
  }

  async aiProvider(): Promise<string> {
    return (await this.full()).getString('acadus.ai.provider');
  }

  async aiProviderOverride(): Promise<string | null> {
    const view = await this.overrideView();
    return view.has('acadus.ai.provider') ? view.getString('acadus.ai.provider') : null;
  }

  async aiTemperature(): Promise<number> {
    return (await this.full()).getDouble('acadus.ai.http.temperature');
  }

  async aiMaxTokens(): Promise<number> {
    return (await this.full()).getInt('acadus.ai.http.max-tokens');
  }

  async aiRequestTimeoutSeconds(): Promise<number> {
    return (await this.full()).getInt('acadus.ai.http.request-timeout-seconds');
  }

  async aiClaudeCliTimeoutSeconds(): Promise<number> {
    return (await this.full()).getInt('acadus.ai.claude-cli.request-timeout-seconds');
  }

  private async explicitString(configPath: string): Promise<string | null> {
    try {
      return blankToNull((await this.overrideView()).getString(configPath));
    } catch {
      return null;
    }
  }

  agentRoleOverride(role: string, field: 'engine' | 'model'): Promise<string | null> {
    return this.explicitString(`acadus.agents.roles.${role}.${field}`);
  }

  agentDefaultEngineOverride(): Promise<string | null> {
    return this.explicitString('acadus.agents.default-engine');
  }

  /**
   * A value explicitly set in a config file wins, then the setting, then the bundled default. Reading the
   * full configuration first and falling back to the setting on blank would never reach the setting, since
   * `reference.conf` always supplies a value.
   */
  private async layered(configPath: string, settingsValue: string): Promise<string> {
    let explicit: string | null;
    try {
      explicit = (await this.overrideView()).getString(configPath);
    } catch {
      explicit = null;
    }
    if (explicit !== null && explicit.trim() !== '') return explicit;
    if (settingsValue.trim() !== '') return settingsValue;
    try {
      return (await this.full()).getString(configPath);
    } catch {
      return '';
    }
  }

  resolveHttpBaseUrl(settingsValue: string): Promise<string> {
    return this.layered('acadus.ai.http.base-url', settingsValue);
  }

  resolveHttpModel(settingsValue: string): Promise<string> {
    return this.layered('acadus.ai.http.model', settingsValue);
  }

  resolveClaudeCliPath(settingsValue: string): Promise<string> {
    return this.layered('acadus.ai.claude-cli.executable-path', settingsValue);
  }

  resolveClaudeCliModel(settingsValue: string): Promise<string> {
    return this.layered('acadus.ai.claude-cli.model', settingsValue);
  }

  async knowledgeBasePath(): Promise<string> {
    try {
      return (await this.full()).getString('acadus.knowledge-base.path').trim() || 'literature';
    } catch {
      return 'literature';
    }
  }

  async aiContext(): Promise<string> {
    try {
      return (await this.full()).getString('acadus.ai.context');
    } catch {
      return 'sentence';
    }
  }

  async resolveApiKey(): Promise<string | null> {
    const { env, secrets, fs } = this.workspace.platform;
    for (const name of ['ACADUS_API_KEY', 'OPENAI_API_KEY']) {
      const value = env.getEnv(name);
      if (value !== undefined && value.trim() !== '') return value;
    }
    // The user's file only, parsed on its own: never the project file, which is blocked in the build.
    const userFile = this.userConfPath();
    try {
      const text = await fs.readText(userFile);
      const document = await this.reader.parseLayer(text, {
        baseDir: path.dirname(userFile),
        readFile: (file) => fs.readText(file),
        env: env.env,
      });
      const key = document.getString(API_KEY_PATH);
      if (key.trim() !== '') return key;
    } catch {
      // No file, a file that does not parse, or no key in it: try the secret store.
    }
    const stored = await secrets.get(SecretKeys.aiApiKey);
    return stored !== undefined && stored.trim() !== '' ? stored : null;
  }

  async storeApiKey(key: string | null | undefined): Promise<void> {
    const blank = key === null || key === undefined || key.trim() === '';
    await this.workspace.platform.secrets.set(SecretKeys.aiApiKey, blank ? undefined : key);
  }
}
