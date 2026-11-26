import { describe, expect, it } from 'vitest';
import { KB_EXCLUSIONS, withExclusion } from '../../../src/kb/exclusions';

describe('the exclusion of .acadus-kb/ (KB-08)', () => {
  it('names the two settings and the patterns', () => {
    expect(KB_EXCLUSIONS).toEqual([
      { section: 'files', key: 'watcherExclude', pattern: '**/.acadus-kb/**' },
      { section: 'search', key: 'exclude', pattern: '**/.acadus-kb' },
    ]);
  });

  it('adds the pattern to an unset or empty setting', () => {
    expect(withExclusion(undefined, '**/.acadus-kb')).toEqual({ '**/.acadus-kb': true });
    expect(withExclusion({}, '**/.acadus-kb')).toEqual({ '**/.acadus-kb': true });
  });

  it('keeps every entry the person has', () => {
    expect(withExclusion({ '**/node_modules': true, '**/.git': false }, '**/.acadus-kb')).toEqual({
      '**/node_modules': true,
      '**/.git': false,
      '**/.acadus-kb': true,
    });
  });

  it('writes nothing when the pattern has an entry, whatever its value', () => {
    expect(withExclusion({ '**/.acadus-kb': true }, '**/.acadus-kb')).toBeUndefined();
    expect(withExclusion({ '**/.acadus-kb': false }, '**/.acadus-kb')).toBeUndefined();
  });

  it('does not change the object it was given', () => {
    const existing = { a: true };
    withExclusion(existing, 'b');
    expect(existing).toEqual({ a: true });
  });
});
