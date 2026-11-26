import {
  coerceSettingValue,
  type Event,
  isSettingKey,
  isUserOnly,
  type SecretStore,
  settingDef,
  type SettingInspection,
  type SettingKey,
  type Settings,
  type SettingsChangeEvent,
  type SettingsTarget,
  type SettingValue,
  STATE,
  type StateKey,
  type StateStore,
  type StateValue,
  validateSettingValue,
} from '../contracts';
import { Emitter } from '../runtime/Emitter';

/** Values for some settings, by key. */
export type SettingValues = { [K in SettingKey]?: SettingValue<K> };

/**
 * {@link Settings} in memory with the layering and validation of the real thing: workspace over user over
 * default, `application` and `machine` keys refuse a workspace value, invalid values are rejected by
 * `update` and read as the default when injected with `setRaw`.
 */
export class InMemorySettings implements Settings {
  private readonly user = new Map<string, unknown>();
  private readonly workspace = new Map<string, unknown>();
  private readonly emitter = new Emitter<SettingsChangeEvent>();
  /** Every `update` call, for assertions. */
  readonly updates: { key: SettingKey; value: unknown; target: SettingsTarget }[] = [];

  constructor(initial: { user?: SettingValues; workspace?: SettingValues } = {}) {
    for (const [key, value] of Object.entries(initial.user ?? {})) this.user.set(key, value);
    for (const [key, value] of Object.entries(initial.workspace ?? {}))
      this.workspace.set(key, value);
  }

  readonly onDidChange: Event<SettingsChangeEvent> = this.emitter.event;

  get<K extends SettingKey>(key: K): SettingValue<K> {
    return this.inspect(key).effective;
  }

  inspect<K extends SettingKey>(key: K): SettingInspection<SettingValue<K>> {
    const def = settingDef(key);
    const user = this.valid(key, this.user.get(key));
    const workspace = isUserOnly(key) ? undefined : this.valid(key, this.workspace.get(key));
    return { default: def.default, user, workspace, effective: workspace ?? user ?? def.default };
  }

  private valid<K extends SettingKey>(key: K, raw: unknown): SettingValue<K> | undefined {
    if (raw === undefined) return undefined;
    return validateSettingValue(key, raw) === undefined ? (raw as SettingValue<K>) : undefined;
  }

  async update<K extends SettingKey>(
    key: K,
    value: SettingValue<K> | undefined,
    target: SettingsTarget,
  ): Promise<void> {
    this.updates.push({ key, value, target });
    if (!isSettingKey(key)) throw new Error(`Unknown setting ${String(key)}`);
    if (target === 'workspace' && isUserOnly(key)) {
      throw new Error(
        `${key} has scope ${settingDef(key).scope} and cannot be set in a workspace.`,
      );
    }
    if (value !== undefined) {
      const problem = validateSettingValue(key, value);
      if (problem) throw new Error(problem);
    }
    const layer = target === 'user' ? this.user : this.workspace;
    if (value === undefined) layer.delete(key);
    else layer.set(key, value);
    this.fire([key]);
  }

  /** Put a raw value into a layer without validation, as a hand-edited settings file would. */
  setRaw(key: string, value: unknown, target: SettingsTarget): void {
    (target === 'user' ? this.user : this.workspace).set(key, value);
    if (isSettingKey(key)) this.fire([key]);
  }

  /** The value `get` would return for a raw value, for tests of coercion. */
  coerce<K extends SettingKey>(key: K, raw: unknown): SettingValue<K> {
    return coerceSettingValue(key, raw);
  }

  private fire(keys: SettingKey[]): void {
    this.emitter.fire({ keys, affects: (k) => keys.includes(k) });
  }
}

/** {@link SecretStore} in memory. */
export class InMemorySecrets implements SecretStore {
  private readonly values = new Map<string, string>();
  /** Every `set` call, in order. The values are kept so tests can check what was stored; never log them. */
  readonly writes: { key: string; value: string | undefined }[] = [];

  constructor(initial: Record<string, string> = {}) {
    for (const [key, value] of Object.entries(initial)) this.values.set(key, value);
  }

  get(key: string): Promise<string | undefined> {
    const value = this.values.get(key);
    return Promise.resolve(value === undefined || value === '' ? undefined : value);
  }

  set(key: string, value: string | undefined): Promise<void> {
    this.writes.push({ key, value });
    if (value === undefined || value === '') this.values.delete(key);
    else this.values.set(key, value);
    return Promise.resolve();
  }

  /** The keys that currently hold a value. */
  keys(): string[] {
    return [...this.values.keys()];
  }
}

function sameShape(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b);
  if (typeof a !== typeof b) return false;
  return (a === null) === (b === null);
}

/** {@link StateStore} in memory. A stored value of a different shape than the default reads as the default. */
export class InMemoryStateStore implements StateStore {
  private readonly values = new Map<string, unknown>();
  private readonly emitter = new Emitter<{ readonly key: StateKey }>();

  constructor(initial: { [K in StateKey]?: StateValue<K> } = {}) {
    for (const [key, value] of Object.entries(initial)) this.values.set(key, value);
  }

  readonly onDidChange = this.emitter.event;

  get<K extends StateKey>(key: K): StateValue<K> {
    const def = STATE[key];
    const stored = this.values.get(key);
    if (stored === undefined || !sameShape(stored, def.default))
      return def.default as StateValue<K>;
    return stored as StateValue<K>;
  }

  update<K extends StateKey>(key: K, value: StateValue<K> | undefined): Promise<void> {
    if (value === undefined) this.values.delete(key);
    else this.values.set(key, value);
    this.emitter.fire({ key });
    return Promise.resolve();
  }

  /** Put a raw value in, for tests of the shape check. */
  setRaw(key: StateKey, value: unknown): void {
    this.values.set(key, value);
  }
}
