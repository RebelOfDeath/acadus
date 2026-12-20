import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  coerceSettingValue,
  Emitter,
  type Event,
  isSettingKey,
  isUserOnly,
  settingDef,
  type SettingInspection,
  type SettingKey,
  type Settings,
  type SettingsChangeEvent,
  type SettingsTarget,
  type SettingValue,
  validateSettingValue,
} from '@acadus/core';

/** Folder and file names of the CLI's settings layers. Keys inside are the `acadus.*` setting keys. */
export const SETTINGS_FILE = 'settings.json';

export interface LayeredSettingsOptions {
  /** `<home>/.acadus/settings.json`: the user's settings, for all projects. */
  userFile: string;
  /** `<project>/.acadus/settings.json`: this project's settings. Ignored for keys that only the user may set. */
  projectFile: string;
  /** Environment variables, for example `ACADUS_LATEX_ENGINE`. They win over both files. */
  env: Readonly<Record<string, string | undefined>>;
  /** Defaults of the running mode, below both files and above the built-in default. */
  modeDefaults?: Partial<{ [K in SettingKey]: SettingValue<K> }>;
}

/**
 * The name of the environment variable that sets `key`: the key without `acadus.`, camel case split into
 * words, upper case, joined by underscores and prefixed with `ACADUS_`. `acadus.latex.rootDocument` reads
 * `ACADUS_LATEX_ROOT_DOCUMENT`.
 */
export function settingEnvName(key: string): string {
  const rest = key.startsWith('acadus.') ? key.slice('acadus.'.length) : key;
  return `ACADUS_${rest
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[.-]/g, '_')
    .toUpperCase()}`;
}

/**
 * Whether the project's file may set `key`. A key that only the user may set, and a key that chooses which
 * program runs, never comes from a repository: a command line has no workspace trust prompt, so the files
 * of a project it has just cloned are not trusted to pick executables.
 */
function projectMayHold(key: SettingKey): boolean {
  return !isUserOnly(key) && !settingDef(key).restricted;
}

interface CachedFile {
  stamp: string;
  values: Record<string, unknown>;
}

function readJsonObject(file: string, cache: Map<string, CachedFile>): Record<string, unknown> {
  let stamp: string;
  try {
    const stat = statSync(file);
    stamp = `${stat.mtimeMs}:${stat.size}`;
  } catch {
    cache.delete(file);
    return {};
  }
  const cached = cache.get(file);
  if (cached?.stamp === stamp) return cached.values;
  let values: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      values = parsed as Record<string, unknown>;
    }
  } catch {
    // A file that does not parse counts as empty, like the other config files.
  }
  cache.set(file, { stamp, values });
  return values;
}

function parseEnvValue(key: SettingKey, text: string): unknown {
  const def = settingDef(key);
  switch (def.type) {
    case 'string':
      return text;
    case 'boolean': {
      const lowered = text.trim().toLowerCase();
      if (['true', '1', 'yes', 'on'].includes(lowered)) return true;
      if (['false', '0', 'no', 'off'].includes(lowered)) return false;
      return undefined;
    }
    case 'integer':
    case 'number': {
      const parsed = Number(text);
      return text.trim() === '' || Number.isNaN(parsed) ? undefined : parsed;
    }
    case 'object':
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return undefined;
      }
  }
}

/**
 * {@link Settings} for a host without an editor. Layers, highest first: environment variables, the project's
 * `.acadus/settings.json`, the user's `~/.acadus/settings.json`, the defaults of the running mode, and the
 * built-in defaults. A key that only the user may set (an executable path, for instance) is never read from
 * the project file, and neither is a key that chooses a program, so a repository cannot choose which program
 * runs. A value that fails validation reads
 * as unset.
 */
export class LayeredSettings implements Settings {
  private readonly emitter = new Emitter<SettingsChangeEvent>();
  private readonly cache = new Map<string, CachedFile>();

  readonly onDidChange: Event<SettingsChangeEvent> = this.emitter.event;

  constructor(private readonly options: LayeredSettingsOptions) {}

  get<K extends SettingKey>(key: K): SettingValue<K> {
    return this.inspect(key).effective;
  }

  inspect<K extends SettingKey>(key: K): SettingInspection<SettingValue<K>> {
    const def = settingDef(key);
    const valid = (raw: unknown): SettingValue<K> | undefined =>
      raw !== undefined && validateSettingValue(key, raw) === undefined
        ? (raw as SettingValue<K>)
        : undefined;
    const fromEnv = (): SettingValue<K> | undefined => {
      const text = this.options.env[settingEnvName(key)];
      return text === undefined ? undefined : valid(parseEnvValue(key, text));
    };
    const environment = fromEnv();
    const user = environment ?? valid(readJsonObject(this.options.userFile, this.cache)[key]);
    const workspace = projectMayHold(key)
      ? valid(readJsonObject(this.options.projectFile, this.cache)[key])
      : undefined;
    const modeDefault = valid(this.options.modeDefaults?.[key]);
    return {
      default: def.default,
      user,
      workspace,
      effective: coerceSettingValue(
        key,
        environment ?? workspace ?? user ?? modeDefault ?? def.default,
      ),
    };
  }

  async update<K extends SettingKey>(
    key: K,
    value: SettingValue<K> | undefined,
    target: SettingsTarget,
  ): Promise<void> {
    if (!isSettingKey(key)) throw new Error(`Unknown setting ${String(key)}.`);
    if (target === 'workspace' && !projectMayHold(key)) {
      throw new Error(
        `${key} cannot be set for a project (${isUserOnly(key) ? `scope ${settingDef(key).scope}` : 'it chooses a program to run'}). Set it in ~/.acadus/settings.json or in the environment.`,
      );
    }
    if (value !== undefined) {
      const problem = validateSettingValue(key, value);
      if (problem) throw new Error(problem);
    }
    const file = target === 'user' ? this.options.userFile : this.options.projectFile;
    const values = { ...readJsonObject(file, this.cache) };
    if (value === undefined) delete values[key];
    else values[key] = value;
    mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(values, null, 2)}\n`);
    renameSync(temporary, file);
    this.cache.delete(file);
    this.emitter.fire({ keys: [key], affects: (k) => k === key });
    await Promise.resolve();
  }

  dispose(): void {
    this.emitter.dispose();
  }
}
