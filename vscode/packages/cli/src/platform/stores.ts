import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  Emitter,
  type Event,
  type SecretStore,
  STATE,
  type StateKey,
  type StateStore,
  type StateValue,
} from '@acadus/core';

function readJson(file: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function writeJson(file: string, value: unknown, mode?: number): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(
    temporary,
    `${JSON.stringify(value, null, 2)}\n`,
    mode === undefined ? {} : { mode },
  );
  renameSync(temporary, file);
  if (mode !== undefined) chmodSync(file, mode);
}

/**
 * Secrets in `~/.acadus/secrets.json`, readable by the user only (mode 0600). The IDEs keep them in the
 * operating system's key store; a command line tool has none that works the same on every machine.
 */
export class FileSecretStore implements SecretStore {
  constructor(private readonly file: string) {}

  get(key: string): Promise<string | undefined> {
    const value = readJson(this.file)[key];
    return Promise.resolve(typeof value === 'string' && value !== '' ? value : undefined);
  }

  set(key: string, value: string | undefined): Promise<void> {
    const values = readJson(this.file);
    if (value === undefined || value === '') delete values[key];
    else values[key] = value;
    writeJson(this.file, values, 0o600);
    return Promise.resolve();
  }
}

interface StateFile {
  global?: Record<string, unknown>;
  projects?: Record<string, Record<string, unknown>>;
}

/**
 * Remembered choices that are not preferences (the template a project was scaffolded with, the last
 * target of a producer, onboarding progress). Kept in `~/.acadus/cli-state.json`, per project folder for
 * the workspace scope and shared for the global scope, never inside the project.
 */
export class FileStateStore implements StateStore {
  private readonly emitter = new Emitter<{ readonly key: StateKey }>();
  readonly onDidChange: Event<{ readonly key: StateKey }> = this.emitter.event;

  constructor(
    private readonly file: string,
    private readonly projectRoot: string,
  ) {}

  private read(): StateFile {
    try {
      statSync(this.file);
    } catch {
      return {};
    }
    return readJson(this.file);
  }

  get<K extends StateKey>(key: K): StateValue<K> {
    const def = STATE[key];
    const file = this.read();
    const layer = def.scope === 'global' ? file.global : file.projects?.[this.projectRoot];
    const stored = layer?.[key];
    return (stored === undefined ? def.default : stored) as StateValue<K>;
  }

  update<K extends StateKey>(key: K, value: StateValue<K> | undefined): Promise<void> {
    const def = STATE[key];
    const file = this.read();
    const layer: Record<string, unknown> =
      def.scope === 'global'
        ? (file.global ??= {})
        : ((file.projects ??= {})[this.projectRoot] ??= {});
    if (value === undefined) delete layer[key];
    else layer[key] = value;
    writeJson(this.file, file);
    this.emitter.fire({ key });
    return Promise.resolve();
  }
}
