import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fixturePath } from '@acadus/test-fixtures';

/** Absolute path inside `fixtures/plugin-testdata`. */
export function pluginData(...segments: string[]): string {
  return fixturePath('plugin-testdata', ...segments);
}

export function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** Every `.json` file of a plugin-testdata folder, as `[name, parsed]`. */
export function jsonCases(...segments: string[]): [string, Record<string, unknown>][] {
  const dir = pluginData(...segments);
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => [name, readJson(path.join(dir, name)) as Record<string, unknown>]);
}

/** A copy of `value` without `key` (so tests need no unused destructured variables). */
export function omit(value: object, ...keys: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
}
