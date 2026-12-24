import { readFileSync } from 'node:fs';
import { fixturePath } from '@acadus/test-fixtures';
import { describe, expect, it } from 'vitest';
import { type TypedNumbers, typedNumbers } from '../../src/kb/typedNumbers';

/** The cases that this port and the Kotlin plugin (`TypedNumbersTest`) share. */
interface Cases {
  values: Record<string, string>;
  cases: (TypedNumbers & { name: string; text: string[]; values?: Record<string, string> })[];
}

const shared = JSON.parse(
  readFileSync(fixturePath('typed-numbers', 'cases.json'), 'utf8'),
) as Cases;

describe('numbers typed by hand', () => {
  for (const c of shared.cases) {
    it(c.name, () => {
      const values = Object.entries(c.values ?? shared.values).map(([id, shown]) => ({
        id,
        shown,
      }));
      expect(typedNumbers(c.text.join('\n'), values)).toEqual({
        typed: c.typed,
        tables: c.tables,
      });
    });
  }
});
