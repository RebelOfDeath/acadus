import * as hocon from '@o3co/ts.hocon';
import {
  type ConfigDocument,
  ConfigLookupError,
  ConfigParseError,
  type ConfigParseOptions,
  type ConfigReader,
  ConfigResolveError,
} from './ConfigReader';

function definedEnv(
  env: Readonly<Record<string, string | undefined>> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env ?? {})) if (value !== undefined) out[key] = value;
  return out;
}

function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split('\n')[0] ?? text;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function removePath(obj: Record<string, unknown>, segments: string[]): void {
  const [head, ...rest] = segments;
  if (head === undefined || !(head in obj)) return;
  if (rest.length === 0) {
    delete obj[head];
    return;
  }
  const child = obj[head];
  if (isPlainObject(child)) removePath(child, rest);
}

/** Wraps `@o3co/ts.hocon` behind {@link ConfigDocument}. */
class HoconDocument implements ConfigDocument {
  constructor(
    private readonly config: hocon.Config,
    private readonly env: Record<string, string>,
  ) {}

  private read<T>(path: string, read: (config: hocon.Config) => T): T {
    try {
      return read(this.config);
    } catch (error) {
      throw new ConfigLookupError(`${path}: ${firstLine(error)}`, path);
    }
  }

  has(path: string): boolean {
    try {
      return this.config.has(path);
    } catch {
      return false;
    }
  }

  getString(path: string): string {
    return this.read(path, (c) => c.getString(path));
  }

  getInt(path: string): number {
    return this.read(path, (c) => {
      const value = c.getNumber(path);
      if (!Number.isInteger(value)) throw new Error(`${path} is not an integer`);
      return value;
    });
  }

  getDouble(path: string): number {
    return this.read(path, (c) => c.getNumber(path));
  }

  getBoolean(path: string): boolean {
    return this.read(path, (c) => c.getBoolean(path));
  }

  getDurationMs(path: string): number {
    return this.read(path, (c) => c.getDuration(path, 'ms'));
  }

  getBytes(path: string): number {
    return this.read(path, (c) => c.getBytes(path));
  }

  withFallback(fallback: ConfigDocument): ConfigDocument {
    if (!(fallback instanceof HoconDocument)) {
      throw new TypeError('A document can only fall back to a document of the same reader.');
    }
    return new HoconDocument(this.config.withFallback(fallback.config), {
      ...fallback.env,
      ...this.env,
    });
  }

  withoutPath(path: string): ConfigDocument {
    if (!this.has(path)) return this;
    // The library has no `withoutPath`: take the layer through a plain object.
    const object = this.config.resolve({ allowUnresolved: true }).toObject();
    if (isPlainObject(object)) removePath(object, path.split('.'));
    return new HoconDocument(hocon.fromMap(isPlainObject(object) ? object : {}), this.env);
  }

  resolve(options: { allowUnresolved?: boolean } = {}): ConfigDocument {
    try {
      return new HoconDocument(
        this.config.resolve({ allowUnresolved: options.allowUnresolved ?? false }),
        this.env,
      );
    } catch (error) {
      throw new ConfigResolveError(firstLine(error));
    }
  }

  toObject(): unknown {
    try {
      return this.config.toObject();
    } catch (error) {
      throw new ConfigLookupError(firstLine(error), '');
    }
  }
}

/**
 * The {@link ConfigReader} on `@o3co/ts.hocon` (pinned to the version the spike tested, decision L15).
 * It differs from Typesafe Config in a few places that `test/config/typesafeSnapshot.test.ts` lists.
 */
export class HoconConfigReader implements ConfigReader {
  async parseLayer(text: string, options: ConfigParseOptions = {}): Promise<ConfigDocument> {
    const env = definedEnv(options.env);
    try {
      const config = await hocon.parseAsync(text, {
        baseDir: options.baseDir,
        env,
        readFile: options.readFile,
        resolveSubstitutions: false,
        originDescription: options.originDescription,
      });
      return new HoconDocument(config, env);
    } catch (error) {
      throw new ConfigParseError(firstLine(error));
    }
  }

  async empty(options: Pick<ConfigParseOptions, 'env'> = {}): Promise<ConfigDocument> {
    // An empty text parsed with the environment keeps the variables for substitutions in the layers below.
    return this.parseLayer('', { env: options.env });
  }
}
