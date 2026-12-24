import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  authorName,
  type CommentAnchor,
  type CommentEvent,
  findLinks,
  formatEvent,
  locate,
  makeAnchor,
  parseEvent,
  reduceThread,
} from '../../src/comments';

/** The cases that the Kotlin plugin runs too (`CommentCasesTest.kt`). */
interface Cases {
  reducer: { name: string; events: unknown[]; expect: unknown }[];
  files: { name: string; id: string; text: string; problem: string | null }[];
  anchors: {
    name: string;
    source: string;
    start: number;
    end: number;
    anchor: CommentAnchor;
    checks: { source: string; start?: number; end?: number; changed?: boolean; lost?: string }[];
  }[];
  links: { name: string; text: string; links: unknown[] }[];
  authorNames: [string, string][];
}

const cases = JSON.parse(
  readFileSync(join(__dirname, '../../../test-fixtures/fixtures/comments/cases.json'), 'utf8'),
) as Cases;

function parsed(value: unknown): CommentEvent {
  const { id, thread } = value as { id: string; thread: string };
  const result = parseEvent(JSON.stringify(value), thread, id);
  if (!('event' in result)) throw new Error(`${id}: ${result.problem}`);
  return result.event;
}

function state(events: readonly CommentEvent[]): unknown {
  const thread = reduceThread('t', events);
  if (!thread) return null;
  return {
    status: thread.status,
    resolvedBy: thread.resolvedBy?.name ?? null,
    deleted: thread.deleted,
    messages: thread.messages.map(({ id, text, deleted, edited, conflict }) => ({
      id,
      text,
      deleted,
      edited,
      conflict,
    })),
  };
}

describe('shared comment cases: state', () => {
  it.each(cases.reducer)('$name', ({ events, expect: wanted }) => {
    const all = events.map(parsed);
    expect(state(all)).toEqual(wanted);
    // The order in which the files are read does not matter.
    expect(state([...all].reverse())).toEqual(wanted);
    expect(state([...all.slice(1), ...all.slice(0, 1), ...all])).toEqual(wanted);
  });
});

describe('shared comment cases: files', () => {
  it.each(cases.files)('$name', ({ id, text, problem }) => {
    const result = parseEvent(text, 't', id);
    expect('problem' in result ? result.problem : null).toBe(problem);
    if ('event' in result) {
      expect(parseEvent(formatEvent(result.event), 't', id)).toEqual(result);
    }
  });
});

describe('shared comment cases: anchoring', () => {
  it.each(cases.anchors)('$name', ({ source, start, end, anchor, checks }) => {
    expect(makeAnchor('main.tex', source, start, end)).toEqual(anchor);
    for (const check of checks) {
      const { start: from, end: to, changed, lost } = check;
      const wanted =
        lost === undefined ? { start: from, end: to, ...(changed ? { changed } : {}) } : { lost };
      expect(locate(anchor, check.source), check.source).toEqual(wanted);
    }
  });
});

describe('shared comment cases: links and names', () => {
  it.each(cases.links)('$name', ({ text, links }) => {
    expect(findLinks(text)).toEqual(links);
  });

  it.each(cases.authorNames)('%j is stored as %j', (raw, name) => {
    expect(authorName(raw)).toBe(name);
  });
});
