import { describe, expect, it } from 'vitest';
import { resolveCacheDir } from '../../src/contracts';
import { NodeEnvironment } from '../../src/node';

describe('resolveCacheDir', () => {
  it('uses ~/Library/Caches/Acadus on macOS, where the Kotlin plugin keeps its biber copy', () => {
    expect(resolveCacheDir({ platform: 'darwin', homeDir: '/Users/ana', env: {} })).toBe(
      '/Users/ana/Library/Caches/Acadus',
    );
  });

  it('uses XDG_CACHE_HOME on Linux when it is absolute, else ~/.cache', () => {
    expect(
      resolveCacheDir({
        platform: 'linux',
        homeDir: '/home/ana',
        env: { XDG_CACHE_HOME: '/data/cache' },
      }),
    ).toBe('/data/cache/acadus');
    expect(resolveCacheDir({ platform: 'linux', homeDir: '/home/ana', env: {} })).toBe(
      '/home/ana/.cache/acadus',
    );
    expect(
      resolveCacheDir({
        platform: 'linux',
        homeDir: '/home/ana',
        env: { XDG_CACHE_HOME: 'relative' },
      }),
    ).toBe('/home/ana/.cache/acadus');
    expect(
      resolveCacheDir({ platform: 'linux', homeDir: '/home/ana', env: { XDG_CACHE_HOME: '' } }),
    ).toBe('/home/ana/.cache/acadus');
  });

  it('uses LOCALAPPDATA on Windows, else AppData/Local under the home folder', () => {
    expect(
      resolveCacheDir({
        platform: 'win32',
        homeDir: 'C:\\Users\\Ana',
        env: { LOCALAPPDATA: 'C:\\Users\\Ana\\AppData\\Local' },
      }),
    ).toBe('C:\\Users\\Ana\\AppData\\Local\\Acadus\\Cache');
    expect(resolveCacheDir({ platform: 'win32', homeDir: 'C:\\Users\\Ana', env: {} })).toBe(
      'C:\\Users\\Ana\\AppData\\Local\\Acadus\\Cache',
    );
  });

  it('handles a home folder with spaces and unicode', () => {
    expect(resolveCacheDir({ platform: 'darwin', homeDir: '/Users/Zoë Müller', env: {} })).toBe(
      '/Users/Zoë Müller/Library/Caches/Acadus',
    );
  });
});

describe('NodeEnvironment', () => {
  it('takes its values from overrides and derives the cache folder and path separator', () => {
    const env = new NodeEnvironment({
      platform: 'darwin',
      homeDir: '/Users/ana',
      tempDir: '/tmp',
      env: { PATH: '/bin' },
    });
    expect(env.cacheDir).toBe('/Users/ana/Library/Caches/Acadus');
    expect(env.pathSeparator).toBe(':');
    expect(env.getEnv('PATH')).toBe('/bin');
  });

  it('looks variables up without regard to case on Windows only', () => {
    const win = new NodeEnvironment({ platform: 'win32', env: { Path: 'C:\\bin' } });
    expect(win.getEnv('PATH')).toBe('C:\\bin');
    expect(win.pathSeparator).toBe(';');
    const linux = new NodeEnvironment({ platform: 'linux', env: { Path: '/x' } });
    expect(linux.getEnv('PATH')).toBeUndefined();
  });

  it('describes the running machine by default', () => {
    const env = new NodeEnvironment();
    expect(env.platform).toBe(process.platform);
    expect(env.homeDir.length).toBeGreaterThan(0);
  });
});
