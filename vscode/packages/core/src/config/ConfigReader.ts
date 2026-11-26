/**
 * What the rest of `packages/core` needs from a HOCON library. Nothing outside `config/` imports the
 * library itself, so an own parser can replace it without touching callers (decision L15).
 *
 * The shape follows what `AcadusConfig.buildConfig` does with Typesafe Config:
 * `project.withFallback(user).withFallback(reference).resolve()`.
 */

/** The text of a layer is not HOCON, or an include could not be read. */
export class ConfigParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigParseError';
  }
}

/** A required substitution has no value, or substitutions form a cycle. */
export class ConfigResolveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigResolveError';
  }
}

/** A path is missing, null, unresolved or has a value of another type. */
export class ConfigLookupError extends Error {
  readonly path: string;
  constructor(message: string, path: string) {
    super(message);
    this.name = 'ConfigLookupError';
    this.path = path;
  }
}

/**
 * A parsed layer, or several layers merged. Immutable. A document may still hold substitutions until
 * `resolve` runs; a typed read on an unresolved path throws {@link ConfigLookupError}.
 */
export interface ConfigDocument {
  /** True when the path has a value that is not null. */
  has(path: string): boolean;
  /** The string at `path`. Numbers and booleans read as their text, as in Typesafe Config. */
  getString(path: string): string;
  /** The integer at `path`. A fraction is an error (Typesafe truncates it; a known divergence). */
  getInt(path: string): number;
  getDouble(path: string): number;
  getBoolean(path: string): boolean;
  /** A duration such as `10s` or `2 minutes`, in milliseconds. */
  getDurationMs(path: string): number;
  /** A size such as `512M` or `1 GiB`, in bytes. */
  getBytes(path: string): number;
  /** This document over `fallback`: keys of `this` win, objects merge, substitutions see both. */
  withFallback(fallback: ConfigDocument): ConfigDocument;
  /**
   * The document without `path`. Substitutions that cannot be resolved inside this document alone are
   * dropped (Typesafe keeps them for the later merge), which only matters for a layer that holds the
   * removed key and a substitution that points into another layer.
   */
  withoutPath(path: string): ConfigDocument;
  /**
   * Resolve substitutions, with environment variables as the last source. Throws
   * {@link ConfigResolveError} for a required substitution without a value. With `allowUnresolved`
   * such substitutions are left out instead.
   */
  resolve(options?: { allowUnresolved?: boolean }): ConfigDocument;
  /** The whole document as plain JSON values. Throws when substitutions remain. */
  toObject(): unknown;
}

export interface ConfigParseOptions {
  /** Directory that relative `include` statements start from. */
  baseDir?: string;
  /** Reads an included file by absolute path. A missing file rejects with a Node error whose `code` is `ENOENT`. */
  readFile?: (absolutePath: string) => Promise<string>;
  /** Variables that `${NAME}` falls back to. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Names the layer in error messages. */
  originDescription?: string;
}

export interface ConfigReader {
  /** Parse one layer without resolving it. Throws {@link ConfigParseError}. */
  parseLayer(text: string, options?: ConfigParseOptions): Promise<ConfigDocument>;
  /** A document with no keys. */
  empty(options?: Pick<ConfigParseOptions, 'env'>): Promise<ConfigDocument>;
}
