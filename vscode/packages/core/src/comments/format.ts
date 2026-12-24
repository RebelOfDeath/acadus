/**
 * The files of comment threads. Every event is its own file that is written once and never changed, so two
 * branches that both reply merge in Git without a conflict:
 * `.acadus/comments/<thread id>/<event id>.json`. Kotlin: `engine/comments/CommentFormat.kt`.
 */
export const COMMENTS_DIR = '.acadus/comments';
export const COMMENT_FORMAT = 'acadus-comment/1';

export const MAX_FILE_BYTES = 64 * 1024;
export const MAX_THREADS = 5000;
export const MAX_EVENTS_PER_THREAD = 2000;
export const MAX_TEXT = 10_000;
export const MAX_QUOTE = 4000;
export const MAX_CONTEXT = 200;
export const MAX_NAME = 200;
export const MAX_SEEN = 2000;

/** Ids name folders and files, so they hold no dot and no separator. */
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export const COMMENT_KINDS = ['comment', 'reply', 'edit', 'delete', 'resolve', 'reopen'] as const;
export type CommentEventKind = (typeof COMMENT_KINDS)[number];

export interface CommentAuthor {
  readonly name: string;
  /** Written by an AI agent for the person named. */
  readonly agent: boolean;
}

/** Where a thread belongs. The text is stored with single spaces. */
export interface CommentAnchor {
  /** Relative to the project, with `/`. */
  readonly file: string;
  readonly quote: string;
  readonly before: string;
  readonly after: string;
  /** Which of the equal passages of the file, from 1, when the comment was made. */
  readonly occurrence: number;
  /** How many equal passages the file had then. */
  readonly occurrences: number;
}

export interface CommentEvent {
  readonly id: string;
  readonly thread: string;
  readonly kind: CommentEventKind;
  /** ISO 8601 in UTC with milliseconds. */
  readonly at: string;
  readonly author: CommentAuthor;
  /** The latest events of the thread that the author had seen. */
  readonly seen: readonly string[];
  /** `comment`, `reply` and `edit`. */
  readonly text?: string;
  /** The message that `edit` and `delete` change. */
  readonly target?: string;
  /** `comment` only. */
  readonly anchor?: CommentAnchor;
}

export function isId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}

/** A project-relative path with `/` that cannot leave the project. */
export function isSafeRelativePath(value: string): boolean {
  if (value === '' || value.length > 1000) return false;
  if (value.startsWith('/') || value.includes('\\') || value.includes('\0')) return false;
  if (/^[A-Za-z]:/.test(value)) return false;
  return value.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

/** A new event id: the time, which keeps a folder listing in order, and 8 random hex digits. */
export function eventId(at: string, random: string): string {
  return `${at.replace(/[-:.]/g, '')}-${random}`;
}

export type ParsedEvent = { event: CommentEvent } | { problem: string };

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function textOf(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max;
}

function filled(value: unknown, max: number): value is string {
  return textOf(value, max) && value.trim() !== '';
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 1e9;
}

function anchorOf(value: unknown): CommentAnchor | undefined {
  const a = record(value);
  if (!a) return undefined;
  const { file, quote, before, after, occurrence, occurrences } = a;
  if (typeof file !== 'string' || !isSafeRelativePath(file)) return undefined;
  if (!filled(quote, MAX_QUOTE)) return undefined;
  if (!textOf(before, MAX_CONTEXT) || !textOf(after, MAX_CONTEXT)) return undefined;
  if (!count(occurrence) || !count(occurrences) || occurrence > occurrences) return undefined;
  return { file, quote, before, after, occurrence, occurrences };
}

/** Read the text of the file `<thread>/<id>.json`. */
export function parseEvent(text: string, thread: string, id: string): ParsedEvent {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { problem: 'cannot be read as JSON' };
  }
  const value = record(json);
  const format = value?.['format'];
  if (!value || typeof format !== 'string') return { problem: 'is not a comment file' };
  if (format !== COMMENT_FORMAT) {
    return {
      problem: format.startsWith('acadus-comment/')
        ? `has the format ${format.slice(0, 40)}, which this version of Acadus does not know`
        : 'is not a comment file',
    };
  }
  const kind = COMMENT_KINDS.find((known) => known === value['kind']);
  if (kind === undefined) return { problem: 'has an unknown kind' };
  const invalid = (what: string): ParsedEvent => ({ problem: `has no valid ${what}` });
  if (value['id'] !== id) return invalid('id (it differs from the file name)');
  if (value['thread'] !== thread) return invalid('thread (it differs from the folder name)');
  const at = value['at'];
  if (typeof at !== 'string' || !TIME.test(at)) return invalid('time');
  const author = record(value['author']);
  const name = author?.['name'];
  const agent = author?.['agent'];
  if (!filled(name, MAX_NAME) || typeof agent !== 'boolean') return invalid('author');
  const seen = value['seen'];
  if (!Array.isArray(seen) || seen.length > MAX_SEEN || !seen.every(isId)) {
    return invalid('list of seen events');
  }
  const base = { id, thread, kind, at, author: { name, agent }, seen };
  if (kind === 'resolve' || kind === 'reopen') return { event: base };
  const target = typeof value['target'] === 'string' ? value['target'] : undefined;
  if (kind === 'edit' || kind === 'delete') {
    if (!isId(target)) return invalid('target');
    if (kind === 'delete') return { event: { ...base, target } };
  }
  const body = value['text'];
  if (!filled(body, MAX_TEXT)) return invalid('text');
  if (kind === 'edit') return { event: { ...base, target, text: body } };
  if (kind === 'reply') return { event: { ...base, text: body } };
  const anchor = anchorOf(value['anchor']);
  if (!anchor) return invalid('anchor');
  return { event: { ...base, text: body, anchor } };
}

/** The content of an event's file. */
export function formatEvent(event: CommentEvent): string {
  const { id, thread, kind, at, author, seen, target, text, anchor } = event;
  return `${JSON.stringify(
    { format: COMMENT_FORMAT, id, thread, kind, at, author, seen, target, text, anchor },
    null,
    2,
  )}\n`;
}
