import type { FileSystem } from '@acadus/core';

/** The variable that makes the first file system `stat` calls slow, for the tests of a slow disk. */
export const SCAN_DELAY_ENV = 'ACADUS_TEST_SCAN_DELAY_MS';

/**
 * `fs` with its first `count` `stat` calls delayed by `delayMs`: a stand-in for a cold disk, a network drive or
 * a remote workspace, where the folder scan at startup is slow. Everything else passes through unchanged.
 */
export function delayFirstStats(fs: FileSystem, delayMs: number, count = 2): FileSystem {
  let remaining = count;
  return new Proxy(fs, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      const method = value as (...args: unknown[]) => unknown;
      if (property !== 'stat') return method.bind(target);
      return async (...args: unknown[]) => {
        if (remaining > 0) {
          remaining -= 1;
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
        return await method.apply(target, args);
      };
    },
  });
}

/** `fs`, slowed down when the test variable is set to a number of milliseconds; otherwise `fs` itself. */
export function maybeSlowed(
  fs: FileSystem,
  env: Readonly<Record<string, string | undefined>>,
): FileSystem {
  const delay = Number(env[SCAN_DELAY_ENV]);
  return Number.isFinite(delay) && delay > 0 ? delayFirstStats(fs, delay) : fs;
}
