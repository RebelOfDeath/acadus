import type { Event } from './cancellation';
import type { SettingKey, SettingValue } from './settingsRegistry';

/** Where a settings write goes: the user's settings, or this workspace folder's `.vscode/settings.json`. */
export type SettingsTarget = 'user' | 'workspace';

export interface SettingInspection<T> {
  readonly default: T;
  /** The value in user settings, or `undefined` when unset or invalid. */
  readonly user: T | undefined;
  /** The value in this folder's settings, or `undefined` when unset, invalid, or the scope forbids it. */
  readonly workspace: T | undefined;
  /** What `get` returns. */
  readonly effective: T;
}

export interface SettingsChangeEvent {
  /** The keys whose effective value may have changed. */
  readonly keys: readonly SettingKey[];
  affects(key: SettingKey): boolean;
}

/**
 * The typed view of Acadus's settings for one workspace folder. Replaces `AcadusSettings`,
 * `AcadusProjectSettings` and `AcadusRunnerSettings`; the keys and their types are in `SETTINGS`.
 *
 * Rules:
 * - `get` never throws and never returns an invalid value: a value that fails validation (a wrong type
 *   typed into settings JSON) reads as the default. Blank-string fallbacks (an empty codex path means
 *   `codex`) are applied by `resolveSettings`, not here.
 * - Layering is VS Code's: folder over workspace over user over default, limited by each key's scope. There
 *   is no copying of values between layers (the Kotlin plugin's "seeding" is dropped).
 * - Settings come from VS Code only, never from `.idea/`.
 * - A change made through `update` or in the settings editor raises `onDidChange` and the bus event
 *   `settingsChanged`.
 */
export interface Settings {
  get<K extends SettingKey>(key: K): SettingValue<K>;
  inspect<K extends SettingKey>(key: K): SettingInspection<SettingValue<K>>;
  /**
   * Write a value, or remove it with `undefined`. Rejects when the value is invalid for the key, and when
   * `target` is `workspace` for a key whose scope is `application` or `machine`.
   */
  update<K extends SettingKey>(
    key: K,
    value: SettingValue<K> | undefined,
    target: SettingsTarget,
  ): Promise<void>;
  readonly onDidChange: Event<SettingsChangeEvent>;
}
