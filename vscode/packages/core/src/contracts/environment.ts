import path from 'node:path';

/**
 * What the extension needs to know about the machine it runs on. For a remote workspace this is the
 * remote machine, since the extension host runs there.
 */
export interface Environment {
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  /** The user's home directory (`~/.acadus/acadus.conf`, `~/.local/bin` live under it). */
  readonly homeDir: string;
  /** Directory for temporary files and folders. */
  readonly tempDir: string;
  /** Acadus's cache folder (see {@link resolveCacheDir}). Created on first use by whoever writes there. */
  readonly cacheDir: string;
  readonly hostname: string;
  /**
   * The environment child processes get as their base: the login shell's variables where the platform
   * has the notion (the counterpart of IntelliJ's `ParentEnvironmentType.CONSOLE`). Treat as read-only.
   */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Look up a variable. Case-insensitive on Windows, where `Path` and `PATH` are the same variable. */
  getEnv(name: string): string | undefined;
  /** `:` or `;`. */
  readonly pathSeparator: string;
}

/**
 * The folder Acadus keeps cache files in, per platform:
 *
 * - macOS: `~/Library/Caches/Acadus` (what the Kotlin plugin uses for the biber thin copy)
 * - Windows: `%LOCALAPPDATA%\Acadus\Cache`
 * - Linux and others: `$XDG_CACHE_HOME/acadus`, else `~/.cache/acadus`
 */
export function resolveCacheDir(parts: {
  platform: NodeJS.Platform;
  homeDir: string;
  env: Readonly<Record<string, string | undefined>>;
}): string {
  const { platform, homeDir, env } = parts;
  if (platform === 'darwin') return path.posix.join(homeDir, 'Library', 'Caches', 'Acadus');
  if (platform === 'win32') {
    const local = env['LOCALAPPDATA'] ?? env['LocalAppData'];
    const base = local && local.length > 0 ? local : path.win32.join(homeDir, 'AppData', 'Local');
    return path.win32.join(base, 'Acadus', 'Cache');
  }
  const xdg = env['XDG_CACHE_HOME'];
  const base = xdg && path.posix.isAbsolute(xdg) ? xdg : path.posix.join(homeDir, '.cache');
  return path.posix.join(base, 'acadus');
}
