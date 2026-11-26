import { describe, expect, it } from 'vitest';
import {
  insertBibEntry,
  parseBibEntries,
  removeBibEntry,
  replaceBibEntry,
} from '../../src/references';

const entryA = '@article{smith2020foo,\n  title = {Foo},\n  author = {Smith, Jane}\n}';
const entryB = '@book{doe2019bar,\n  title = {Bar},\n  author = {Doe, John}\n}';

describe('BibFileParser', () => {
  it('parses a single entry', () => {
    const entries = parseBibEntries(entryA);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toEqual({ type: 'article', citeKey: 'smith2020foo', rawText: entryA });
  });

  it('parses multiple entries separated by blank lines', () => {
    const entries = parseBibEntries(`${entryA}\n\n${entryB}\n`);
    expect(entries.map((e) => e.citeKey)).toEqual(['smith2020foo', 'doe2019bar']);
  });

  it('handles nested braces inside a field value', () => {
    const text = '@article{nested2021key,\n  title = {A {Special} Title},\n  author = {A}\n}';
    const entries = parseBibEntries(text);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.citeKey).toBe('nested2021key');
    expect(entries[0]?.rawText).toBe(text);
  });

  it('skips comment string and preamble blocks', () => {
    const text = `@comment{ignore this}\n\n@string{acm = "ACM"}\n\n@PREAMBLE{"x"}\n\n${entryA}\n`;
    expect(parseBibEntries(text).map((e) => e.citeKey)).toEqual(['smith2020foo']);
  });

  it('parses an empty file', () => {
    expect(parseBibEntries('')).toEqual([]);
    expect(parseBibEntries('   \n  ')).toEqual([]);
  });

  it('insertEntry appends with a blank-line separator on a non-empty file', () => {
    const result = insertBibEntry(entryA, entryB);
    expect(result).toBe(`${entryA}\n\n${entryB}\n`);
    expect(parseBibEntries(result).map((e) => e.citeKey)).toEqual(['smith2020foo', 'doe2019bar']);
  });

  it('insertEntry on an empty file produces just the new entry with a final newline', () => {
    expect(insertBibEntry('', entryA)).toBe(`${entryA}\n`);
    expect(insertBibEntry('  \n\n', `  ${entryA}  `)).toBe(`${entryA}\n`);
  });

  it('insertEntry puts one blank line after any trailing whitespace', () => {
    expect(insertBibEntry(`${entryA}\n\n\n\n`, entryB)).toBe(`${entryA}\n\n${entryB}\n`);
  });

  it('removeEntry deletes only the matching entry', () => {
    const result = removeBibEntry(`${entryA}\n\n${entryB}\n`, 'smith2020foo');
    expect(result).toBe(`${entryB}\n`);
  });

  it('removeEntry swallows the newline run after the entry, and keeps the text before', () => {
    const result = removeBibEntry(
      `${entryA}\n\n${entryB}\n\n${entryA.replace('smith2020foo', 'c')}\n`,
      'doe2019bar',
    );
    expect(parseBibEntries(result).map((e) => e.citeKey)).toEqual(['smith2020foo', 'c']);
    expect(result).toBe(`${entryA}\n\n${entryA.replace('smith2020foo', 'c')}\n`);
  });

  it('removeEntry is a no-op for an unknown key', () => {
    expect(removeBibEntry(entryA, 'does-not-exist')).toBe(entryA);
  });

  it('removeEntry removes the first of two entries with the same key', () => {
    const second = entryA.replace('Foo', 'Second');
    const result = removeBibEntry(`${entryA}\n\n${second}\n`, 'smith2020foo');
    expect(result).toBe(`${second}\n`);
  });

  it('replaceEntry substitutes the entry text in place while leaving others untouched', () => {
    const replacement = '@article{smith2020foo,\n  title = {Updated Foo}\n}';
    const result = replaceBibEntry(`${entryA}\n\n${entryB}\n`, 'smith2020foo', replacement);
    const entries = new Map(parseBibEntries(result).map((e) => [e.citeKey, e]));
    expect(entries.size).toBe(2);
    expect(entries.get('smith2020foo')?.rawText).toBe(replacement);
    expect(entries.get('doe2019bar')?.rawText).toBe(entryB);
  });

  it('replaceEntry trims the new text and is a no-op for an unknown key', () => {
    expect(replaceBibEntry(entryA, 'smith2020foo', `\n  ${entryB}  \n`)).toBe(entryB);
    const result = replaceBibEntry(entryA, 'does-not-exist', '@article{x,}');
    expect(result).toBe(entryA);
  });

  describe('edge cases', () => {
    it('keeps CRLF and a @string block intact when another entry is added and removed', () => {
      const crlf = (s: string): string => s.replace(/\n/g, '\r\n');
      const original = `${crlf('@string{acm = "ACM"}\n\n' + entryA)}\r\n`;
      const added = insertBibEntry(original, crlf(entryB));
      // The untouched part is identical up to the end of entry A.
      expect(added.startsWith(original.trimEnd())).toBe(true);
      expect(parseBibEntries(added).map((e) => e.citeKey)).toEqual(['smith2020foo', 'doe2019bar']);
      expect(parseBibEntries(added)[0]?.rawText).toBe(crlf(entryA));
      const removed = removeBibEntry(added, 'doe2019bar');
      // The blank-line separator before the removed entry stays (only the run after it is swallowed).
      expect(removed).toBe(`${original.trimEnd()}\n\n`);
      expect(removed.startsWith(original.trimEnd())).toBe(true);
      expect(parseBibEntries(removed).map((e) => e.citeKey)).toEqual(['smith2020foo']);
    });

    it('stops at the first unmatched brace and returns the entries before it', () => {
      const text = `${entryA}\n\n@article{broken,\n  title = {never closed\n\n${entryB}\n`;
      expect(parseBibEntries(text).map((e) => e.citeKey)).toEqual(['smith2020foo']);
    });

    it('skips an entry with an empty key', () => {
      expect(parseBibEntries('@article{, title={x}}\n\n' + entryB).map((e) => e.citeKey)).toEqual([
        'doe2019bar',
      ]);
    });

    it('takes the key as the text before the first comma, trimmed', () => {
      expect(parseBibEntries('@misc{  spaced key  , title={x}}')[0]?.citeKey).toBe('spaced key');
      expect(parseBibEntries('@misc{onlykey}')[0]?.citeKey).toBe('onlykey');
    });

    it('does not handle braces inside quoted strings (ported as it is)', () => {
      const text = '@article{a,\n  title = "unbalanced { brace",\n  year = {2020}\n}\n\n' + entryB;
      // The stray { is counted, so the first entry swallows the second one.
      expect(parseBibEntries(text).map((e) => e.citeKey)).toEqual([]);
    });

    it('handles unicode and astral characters in values and keys', () => {
      const entry = '@article{müller2021😀,\n  title = {Über Größe 😀},\n}';
      const entries = parseBibEntries(`${entryA}\n\n${entry}\n`);
      expect(entries[1]?.citeKey).toBe('müller2021😀');
      expect(removeBibEntry(`${entryA}\n\n${entry}\n`, 'müller2021😀')).toBe(`${entryA}\n\n`);
    });

    it('removing the first entry drops the leading newlines of what is left', () => {
      expect(removeBibEntry(`\n\n${entryA}\n\n\n${entryB}\n`, 'smith2020foo')).toBe(
        `\n\n${entryB}\n`,
      );
      expect(removeBibEntry(`${entryA}\n\n\n${entryB}\n`, 'smith2020foo')).toBe(`${entryB}\n`);
    });

    it('treats the type case-insensitively for comment blocks', () => {
      expect(parseBibEntries('@Comment{x}\n@STRING{a="b"}\n' + entryA)).toHaveLength(1);
    });

    it('survives a very large file', () => {
      const many = Array.from(
        { length: 5000 },
        (_, i) => `@misc{k${i},\n  title = {T${i}}\n}`,
      ).join('\n\n');
      const entries = parseBibEntries(many);
      expect(entries).toHaveLength(5000);
      expect(entries[4999]?.citeKey).toBe('k4999');
    });
  });
});
