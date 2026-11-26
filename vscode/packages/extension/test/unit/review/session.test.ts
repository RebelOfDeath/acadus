import { describe, expect, it } from 'vitest';
import type { ReviewFile, ReviewRequest } from '@acadus/core';
import {
  CONTEXT_LINES,
  MAX_CHANGE_LINES,
  MAX_EXPAND_LINES,
  MAX_WHOLE_LINES,
  ReviewSession,
  dominantEnding,
  prefixFor,
} from '../../../src/review/session';

function request(...files: ReviewFile[]): ReviewRequest {
  return { title: 'Acadus: Review Changes', files };
}

function numbered(count: number, prefix = 'line'): string {
  return Array.from({ length: count }, (_, i) => `${prefix} ${i + 1}\n`).join('');
}

describe('prefixFor', () => {
  it('uses the plugin list prefixes', () => {
    expect(prefixFor({ path: 'a', current: null, incoming: 'x' })).toBe('[+]');
    expect(prefixFor({ path: 'a', current: 'x', incoming: null })).toBe('[-]');
    expect(prefixFor({ path: 'a', current: 'x', incoming: 'y' })).toBe('[~]');
  });
});

describe('ReviewSession results (PartialAcceptDiffPanel.results)', () => {
  const modified: ReviewFile = {
    path: 'main.tex',
    current: 'a\nb\nc\nd\ne\n',
    incoming: 'A\nb\nc\nd\nE\n',
  };
  const added: ReviewFile = { path: 'new.tex', current: null, incoming: 'new\n' };
  const removed: ReviewFile = { path: 'old.tex', current: 'old\n', incoming: null };

  it('keeps the current content of every file the user never touched', () => {
    const session = new ReviewSession(request(modified, added, removed));
    expect(session.result().files).toEqual([
      {
        path: 'main.tex',
        content: modified.current,
        hunks: [
          {
            index: 0,
            currentStartLine: 1,
            currentLineCount: 1,
            incomingStartLine: 1,
            incomingLineCount: 1,
            accepted: false,
          },
          {
            index: 1,
            currentStartLine: 5,
            currentLineCount: 1,
            incomingStartLine: 5,
            incomingLineCount: 1,
            accepted: false,
          },
        ],
        accepted: false,
      },
      { path: 'new.tex', content: null, hunks: [], accepted: false },
      { path: 'old.tex', content: 'old\n', hunks: [], accepted: false },
    ]);
  });

  it('accepts only the added file: it gets its incoming text, the others stay as they were', () => {
    const session = new ReviewSession(request(modified, added, removed));
    session.setFile(1, true);
    const [main, created, old] = session.result().files;
    expect(created).toEqual({ path: 'new.tex', content: 'new\n', hunks: [], accepted: true });
    expect(main?.content).toBe(modified.current);
    expect(old?.content).toBe('old\n');
  });

  it('deletes a removed file only when its box is checked', () => {
    const session = new ReviewSession(request(removed));
    expect(session.result().files[0]).toMatchObject({ content: 'old\n', accepted: false });
    session.setFile(0, true);
    expect(session.result().files[0]).toEqual({
      path: 'old.tex',
      content: null,
      hunks: [],
      accepted: true,
    });
    session.setFile(0, false);
    expect(session.result().files[0]).toMatchObject({ content: 'old\n' });
  });

  it('applies one hunk of two and reports the flags', () => {
    const session = new ReviewSession(request(modified));
    session.setHunk(0, 1, true);
    const [file] = session.result().files;
    expect(file?.content).toBe('a\nb\nc\nd\nE\n');
    expect(file?.hunks.map((h) => h.accepted)).toEqual([false, true]);
    expect(file?.accepted).toBe(true);
  });

  it('returns the incoming text for accept all and the current text again for reject all', () => {
    const session = new ReviewSession(request(modified, added, removed));
    session.setAll(true);
    expect(session.result().files.map((f) => f.content)).toEqual([
      modified.incoming,
      'new\n',
      null,
    ]);
    expect(session.counts()).toEqual({ accepted: 4, total: 4 });
    session.setAll(false);
    expect(session.result().files.map((f) => f.content)).toEqual([modified.current, null, 'old\n']);
    expect(session.counts()).toEqual({ accepted: 0, total: 4 });
  });

  it('accepts and rejects per file', () => {
    const session = new ReviewSession(request(modified, { ...modified, path: 'other.tex' }));
    session.setFile(1, true);
    expect(session.result().files.map((f) => f.accepted)).toEqual([false, true]);
    expect(session.result().files[1]?.content).toBe(modified.incoming);
  });

  it('ignores a hunk or file index that does not exist', () => {
    const session = new ReviewSession(request(modified));
    session.setHunk(0, 9, true);
    session.setHunk(5, 0, true);
    session.setFile(7, true);
    expect(session.result().files[0]?.content).toBe(modified.current);
  });

  it('returns hunks with 1-based line numbers and zero counts for pure insertions and deletions', () => {
    const session = new ReviewSession(
      request({ path: 'f', current: 'a\nb\nc\nd\ne\nf\n', incoming: 'a\nNEW\nb\nc\nd\nf\n' }),
    );
    expect(session.result().files[0]?.hunks).toMatchObject([
      { currentStartLine: 2, currentLineCount: 0, incomingStartLine: 2, incomingLineCount: 1 },
      { currentStartLine: 5, currentLineCount: 1, incomingStartLine: 6, incomingLineCount: 0 },
    ]);
  });

  it('treats equal contents as identical with nothing to review', () => {
    const session = new ReviewSession(request({ path: 'same', current: 'x\n', incoming: 'x\n' }));
    expect(session.fileViews()[0]?.kind).toBe('identical');
    expect(session.result().files[0]).toEqual({
      path: 'same',
      content: 'x\n',
      hunks: [],
      accepted: false,
    });
    expect(session.counts()).toEqual({ accepted: 0, total: 0 });
  });

  it('survives a file that is null on both sides', () => {
    const session = new ReviewSession(request({ path: 'ghost', current: null, incoming: null }));
    expect(session.result().files[0]).toEqual({
      path: 'ghost',
      content: null,
      hunks: [],
      accepted: false,
    });
  });

  it('handles empty files: an empty current file takes the incoming text through its single hunk', () => {
    const session = new ReviewSession(request({ path: 'e', current: '', incoming: 'filled\n' }));
    expect(session.fileViews()[0]?.kind).toBe('modified');
    expect(session.result().files[0]?.content).toBe('');
    session.setFile(0, true);
    expect(session.result().files[0]).toMatchObject({ content: 'filled\n', accepted: true });
  });

  it('treats an added empty file as an added file with empty content', () => {
    const session = new ReviewSession(request({ path: 'empty.txt', current: null, incoming: '' }));
    session.setFile(0, true);
    expect(session.result().files[0]).toEqual({
      path: 'empty.txt',
      content: '',
      hunks: [],
      accepted: true,
    });
  });

  it('shows binary files as not reviewable and never changes them', () => {
    const binary: ReviewFile = {
      path: 'fig.png',
      current: 'PNG\u0000old',
      incoming: 'PNG\u0000new',
    };
    const addedBinary: ReviewFile = { path: 'new.pdf', current: null, incoming: '%PDF\u0000' };
    const removedBinary: ReviewFile = { path: 'gone.bin', current: '\u0000\u0001', incoming: null };
    const session = new ReviewSession(request(binary, addedBinary, removedBinary));
    expect(session.fileViews().map((v) => [v.kind, v.prefix])).toEqual([
      ['binary', ''],
      ['binary', ''],
      ['binary', ''],
    ]);
    session.setAll(true);
    expect(session.result().files.map((f) => [f.content, f.accepted])).toEqual([
      ['PNG\u0000old', false],
      [null, false],
      ['\u0000\u0001', false],
    ]);
    expect(session.counts().total).toBe(0);
  });

  it('keeps CRLF in lines of rejected hunks and in lines outside the hunks', () => {
    const session = new ReviewSession(
      request({
        path: 'win.tex',
        current: 'a\r\nb\r\nc\r\nd\r\ne\r\n',
        incoming: 'a\r\nB\r\nc\r\nd\r\nE\r\n',
      }),
    );
    session.setHunk(0, 0, true);
    expect(session.result().files[0]?.content).toBe('a\r\nB\r\nc\r\nd\r\ne\r\n');
  });

  it('does not lose a trailing newline difference when a hunk is rejected', () => {
    const session = new ReviewSession(request({ path: 't', current: 'a\nb', incoming: 'a\nb\n' }));
    expect(session.result().files[0]?.content).toBe('a\nb');
    session.setFile(0, true);
    expect(session.result().files[0]?.content).toBe('a\nb\n');
  });

  it('adopts the state a webview sends and ignores entries that do not fit', () => {
    const session = new ReviewSession(request(modified, added));
    session.adopt([
      { hunks: [true, false], whole: false },
      { hunks: [], whole: true },
    ]);
    expect(session.state()).toEqual([
      { hunks: [true, false], whole: false },
      { hunks: [], whole: true },
    ]);
    // Wrong length for the hunks of file 0, a string where a flag belongs, a missing second entry.
    session.adopt([{ hunks: [true], whole: true }]);
    expect(session.state()[0]).toEqual({ hunks: [true, false], whole: false });
    session.adopt([{ hunks: ['yes', 1] as unknown as boolean[], whole: false }]);
    expect(session.state()[0]).toEqual({ hunks: [false, false], whole: false });
    session.adopt('nonsense');
    session.adopt(null);
    expect(session.state()).toHaveLength(2);
  });

  it('keeps unicode paths and contents', () => {
    const session = new ReviewSession(
      request({ path: 'kapitel/größe 日本.tex', current: 'α\n', incoming: 'β\n' }),
    );
    session.setFile(0, true);
    expect(session.result().files[0]).toMatchObject({
      path: 'kapitel/größe 日本.tex',
      content: 'β\n',
    });
  });
});

describe('ReviewSession views', () => {
  it('lists the three kinds with their prefixes', () => {
    const session = new ReviewSession(
      request(
        { path: 'm', current: 'a\n', incoming: 'b\n' },
        { path: 'n', current: null, incoming: 'x\n' },
        { path: 'o', current: 'y\n', incoming: null },
      ),
    );
    expect(session.fileViews().map((v) => v.prefix)).toEqual(['[~]', '[+]', '[-]']);
    expect(session.fileViews().map((v) => v.whole?.label)).toEqual([
      undefined,
      'Add this file',
      'Delete this file',
    ]);
  });

  it('shows only a few lines of context around hunks and hides long unchanged runs', () => {
    const current = numbered(100);
    const incoming = current.replace('line 50\n', 'LINE 50\n');
    const [view] = new ReviewSession(request({ path: 'f', current, incoming })).fileViews();
    expect(view?.blocks.map((b) => b.kind)).toEqual([
      'hidden',
      'equal',
      'change',
      'equal',
      'hidden',
    ]);
    const hidden = view?.blocks[0];
    expect(hidden).toMatchObject({ kind: 'hidden', currentStart: 1, count: 49 - CONTEXT_LINES });
    const change = view?.blocks[2];
    expect(change).toMatchObject({ kind: 'change', currentStart: 50, incomingStart: 50 });
  });

  it('keeps a short unchanged run between two hunks whole', () => {
    const current = numbered(12);
    const incoming = current.replace('line 3\n', 'X\n').replace('line 9\n', 'Y\n');
    const [view] = new ReviewSession(request({ path: 'f', current, incoming })).fileViews();
    expect(view?.blocks.map((b) => b.kind)).toEqual([
      'equal',
      'change',
      'equal',
      'change',
      'equal',
    ]);
  });

  it('hides the middle of a long run between two hunks, with context on both sides', () => {
    const current = numbered(40);
    const incoming = current.replace('line 3\n', 'X\n').replace('line 38\n', 'Y\n');
    const [view] = new ReviewSession(request({ path: 'f', current, incoming })).fileViews();
    expect(view?.blocks.map((b) => b.kind)).toEqual([
      'equal',
      'change',
      'equal',
      'hidden',
      'equal',
      'change',
      'equal',
    ]);
  });

  it('numbers lines on both sides when the hunks change the line count', () => {
    const current = numbered(30);
    const incoming = 'new 1\nnew 2\n' + current.replace('line 20\n', '');
    const [view] = new ReviewSession(request({ path: 'f', current, incoming })).fileViews();
    const changes = view?.blocks.filter((b) => b.kind === 'change') ?? [];
    expect(changes[1]).toMatchObject({ currentStart: 20, incomingStart: 22 });
  });

  it('sends no more than the limit of a very long hunk and offers the rest', () => {
    const current = numbered(MAX_CHANGE_LINES + 50, 'old');
    const incoming = numbered(MAX_CHANGE_LINES + 80, 'new');
    const session = new ReviewSession(request({ path: 'f', current, incoming }));
    const change = session.fileViews()[0]?.blocks[0];
    expect(change).toMatchObject({ kind: 'change', moreCurrent: 50, moreIncoming: 80 });
    if (change?.kind === 'change') {
      expect(change.current).toHaveLength(MAX_CHANGE_LINES);
      expect(change.incoming).toHaveLength(MAX_CHANGE_LINES);
    }
    const all = session.expandChange(0, 0);
    expect(all?.current).toHaveLength(MAX_CHANGE_LINES + 50);
    expect(all?.incoming).toHaveLength(MAX_CHANGE_LINES + 80);
  });

  it('expands a hidden run in steps and reports what remains', () => {
    const current = numbered(MAX_EXPAND_LINES + 500);
    const incoming = 'X\n' + current + 'Y\n';
    const session = new ReviewSession(request({ path: 'f', current, incoming }));
    const hidden = session.fileViews()[0]?.blocks.find((b) => b.kind === 'hidden');
    expect(hidden?.kind).toBe('hidden');
    if (hidden?.kind !== 'hidden') return;
    const first = session.expand(0, hidden.currentStart, hidden.count);
    expect(first?.lines).toHaveLength(MAX_EXPAND_LINES);
    expect(first?.remaining).toBe(hidden.count - MAX_EXPAND_LINES);
    expect(first?.lines[0]?.t).toBe(`line ${hidden.currentStart}`);
  });

  it('refuses to expand ranges that do not exist', () => {
    const session = new ReviewSession(
      request({ path: 'f', current: 'a\nb\n', incoming: 'a\nc\n' }),
    );
    expect(session.expand(0, 0, 1)).toBeUndefined();
    expect(session.expand(0, 1, 99)).toBeUndefined();
    expect(session.expand(0, 1.5, 1)).toBeUndefined();
    expect(session.expand(3, 1, 1)).toBeUndefined();
    expect(session.expandChange(0, 4)).toBeUndefined();
    expect(session.expandWhole(0)).toBeUndefined();
  });

  it('caps the lines of an added file and expands them on request', () => {
    const text = numbered(MAX_WHOLE_LINES + 10);
    const session = new ReviewSession(request({ path: 'big.txt', current: null, incoming: text }));
    const whole = session.fileViews()[0]?.whole;
    expect(whole?.lines).toHaveLength(MAX_WHOLE_LINES);
    expect(whole?.more).toBe(10);
    expect(session.expandWhole(0)?.lines).toHaveLength(MAX_WHOLE_LINES + 10);
  });

  it('marks line endings that differ from the rest of the file and a missing final newline', () => {
    const [view] = new ReviewSession(
      request({ path: 'f', current: 'a\r\nb\r\nc\r\nlast', incoming: 'a\r\nB\r\nc\r\nlast\n' }),
    ).fileViews();
    const change = view?.blocks.find((b) => b.kind === 'change');
    expect(change?.kind === 'change' && change.incoming[0]).toEqual({ t: 'B' });
    const tail = view?.blocks.filter((b) => b.kind === 'change')[1];
    expect(tail?.kind === 'change' && tail.current).toEqual([{ t: 'last', e: 'none' }]);
    expect(tail?.kind === 'change' && tail.incoming).toEqual([{ t: 'last', e: 'LF' }]);
  });

  it('reports a pure line ending change and the dominant endings of the two sides', () => {
    const [view] = new ReviewSession(
      request({ path: 'f', current: 'a\r\nb\r\n', incoming: 'a\nb\n' }),
    ).fileViews();
    expect(view?.endings).toEqual({ current: 'CRLF', incoming: 'LF' });
    const change = view?.blocks[0];
    expect(change).toMatchObject({ kind: 'change', eolOnly: true });
  });

  it('does not call a text change a line ending change', () => {
    const [view] = new ReviewSession(
      request({ path: 'f', current: 'a\r\n', incoming: 'b\n' }),
    ).fileViews();
    expect(view?.blocks[0]).toMatchObject({ kind: 'change', eolOnly: false });
  });

  it('flags a coarse diff', () => {
    const a = numbered(2500, 'a');
    const b = numbered(2500, 'b');
    const [view] = new ReviewSession(request({ path: 'f', current: a, incoming: b })).fileViews();
    expect(view?.coarse).toBe(true);
    expect(view?.hunkCount).toBe(1);
  });
});

describe('dominantEnding', () => {
  it('picks the most common ending and defaults to LF', () => {
    expect(dominantEnding(['a\r\n', 'b\r\n', 'c\n'])).toBe('CRLF');
    expect(dominantEnding(['a\n', 'b\r\n'])).toBe('LF');
    expect(dominantEnding(['a\r', 'b\r', 'c\n'])).toBe('CR');
    expect(dominantEnding([])).toBe('LF');
    expect(dominantEnding(['a'])).toBe('LF');
  });
});
