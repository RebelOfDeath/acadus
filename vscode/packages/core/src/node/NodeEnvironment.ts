import os from 'node:os';
import { type Environment, resolveCacheDir } from '../contracts';

export interface NodeEnvironmentOverrides {
  platform?: NodeJS.Platform;
  arch?: string;
  homeDir?: string;
  tempDir?: string;
  cacheDir?: string;
  hostname?: string;
  env?: Readonly<Record<string, string | undefined>>;
}

/**
 * {@link Environment} from the running Node process. The extension passes the environment it resolved
 * from the login shell as `env` where it has one.
 */
export class NodeEnvironment implements Environment {
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly homeDir: string;
  readonly tempDir: string;
  readonly cacheDir: string;
  readonly hostname: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly pathSeparator: string;

  constructor(overrides: NodeEnvironmentOverrides = {}) {
    this.platform = overrides.platform ?? process.platform;
    this.arch = overrides.arch ?? process.arch;
    this.env = overrides.env ?? process.env;
    this.homeDir = overrides.homeDir ?? os.homedir();
    this.tempDir = overrides.tempDir ?? os.tmpdir();
    this.hostname = overrides.hostname ?? os.hostname();
    this.cacheDir =
      overrides.cacheDir ??
      resolveCacheDir({ platform: this.platform, homeDir: this.homeDir, env: this.env });
    this.pathSeparator = this.platform === 'win32' ? ';' : ':';
  }

  getEnv(name: string): string | undefined {
    if (this.platform !== 'win32') return this.env[name];
    const wanted = name.toUpperCase();
    for (const [key, value] of Object.entries(this.env)) {
      if (key.toUpperCase() === wanted) return value;
    }
    return undefined;
  }
}
