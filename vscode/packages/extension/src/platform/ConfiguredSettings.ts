import {
  coerceSettingValue,
  type Disposable,
  Emitter,
  type Event,
  isSettingKey,
  isUserOnly,
  SETTING_KEYS,
  settingDef,
  type SettingInspection,
  type SettingKey,
  type Settings,
  type SettingsChangeEvent,
  type SettingsTarget,
  type SettingValue,
  validateSettingValue,
} from '@acadus/core';

/** What the editor reports for one key at each layer. Mirrors `WorkspaceConfiguration.inspect`. */
export interface ConfigurationLayers {
  readonly globalValue?: unknown;
  readonly workspaceValue?: unknown;
  readonly workspaceFolderValue?: unknown;
}

/** The part of the editor's configuration API that {@link ConfiguredSettings} uses, for one workspace folder. */
export interface ConfigurationAccess {
  /** The layers of a full key such as `acadus.latex.engine`. */
  inspect(key: string): ConfigurationLayers | undefined;
  /** Write a full key to the user settings or to the folder's `.vscode/settings.json`. */
  update(key: string, value: unknown, target: SettingsTarget): PromiseLike<void>;
  /** Calls `listener` with a predicate that tells whether a full key changed for this folder. */
  onDidChange(listener: (affects: (key: string) => boolean) => void): Disposable;
}

/**
 * {@link Settings} over the editor's configuration (decision D1, L7): folder over workspace over user over
 * default, limited by each key's scope. A value that fails validation reads as the default, so a wrong type
 * typed into settings JSON never reaches the services.
 *
 * Blank-input fallbacks are not applied here; `resolveSettings` does that.
 */
export class ConfiguredSettings implements Settings, Disposable {
  private readonly emitter = new Emitter<SettingsChangeEvent>();
  private readonly subscription: Disposable;

  readonly onDidChange: Event<SettingsChangeEvent> = this.emitter.event;

  constructor(
    private readonly access: ConfigurationAccess,
    /** Called with the changed keys before listeners run (the workspace turns it into the bus event). */
    onChanged?: (keys: readonly SettingKey[]) => void,
  ) {
    this.subscription = access.onDidChange((affects) => {
      const keys = SETTING_KEYS.filter((key) => affects(key));
      if (keys.length === 0) return;
      onChanged?.(keys);
      this.emitter.fire({ keys, affects: (key) => keys.includes(key) });
    });
  }

  get<K extends SettingKey>(key: K): SettingValue<K> {
    return this.inspect(key).effective;
  }

  inspect<K extends SettingKey>(key: K): SettingInspection<SettingValue<K>> {
    const def = settingDef(key);
    const layers = this.access.inspect(key) ?? {};
    const valid = (raw: unknown): SettingValue<K> | undefined =>
      raw !== undefined && validateSettingValue(key, raw) === undefined
        ? (raw as SettingValue<K>)
        : undefined;
    const user = valid(layers.globalValue);
    // application and machine scoped keys cannot be set in a workspace; the editor ignores such values.
    const workspace = isUserOnly(key)
      ? undefined
      : (valid(layers.workspaceFolderValue) ?? valid(layers.workspaceValue));
    return {
      default: def.default,
      user,
      workspace,
      effective: coerceSettingValue(key, workspace ?? user ?? def.default),
    };
  }

  async update<K extends SettingKey>(
    key: K,
    value: SettingValue<K> | undefined,
    target: SettingsTarget,
  ): Promise<void> {
    if (!isSettingKey(key)) throw new Error(`Unknown setting ${String(key)}.`);
    if (target === 'workspace' && isUserOnly(key)) {
      throw new Error(
        `${key} has scope ${settingDef(key).scope} and cannot be set for a workspace. Set it in the user settings.`,
      );
    }
    if (value !== undefined) {
      const problem = validateSettingValue(key, value);
      if (problem) throw new Error(problem);
    }
    await this.access.update(key, value, target);
  }

  dispose(): void {
    this.subscription.dispose();
    this.emitter.dispose();
  }
}
