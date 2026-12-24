import type { CommentAnchor, CommentAuthor, CommentEvent } from './format';

/**
 * The state of a thread, a pure function of its events: the order in which the files are read does not
 * matter. Kotlin: `engine/comments/CommentReducer.kt`.
 */
export interface MessageVersion {
  readonly id: string;
  readonly at: string;
  readonly author: CommentAuthor;
  readonly text: string;
}

export interface CommentMessage {
  /** The id of the event that started the message. */
  readonly id: string;
  readonly at: string;
  readonly author: CommentAuthor;
  /** The current text, empty when the message was deleted. */
  readonly text: string;
  readonly deleted: boolean;
  readonly edited: boolean;
  /** Two people edited the message without seeing each other's text. `history` holds both. */
  readonly conflict: boolean;
  /** The text as first written and after every edit, oldest first. */
  readonly history: readonly MessageVersion[];
}

export interface CommentThread {
  readonly id: string;
  readonly anchor: CommentAnchor;
  readonly status: 'open' | 'resolved';
  /** Who resolved it, while it is resolved. */
  readonly resolvedBy: CommentAuthor | null;
  /** The first comment and the replies, oldest first. */
  readonly messages: readonly CommentMessage[];
  /** Every message was deleted. */
  readonly deleted: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export function compareEvents(
  a: { at: string; id: string },
  b: { at: string; id: string },
): number {
  if (a.at !== b.at) return a.at < b.at ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** The events that no other event names as seen: what the next event's author has seen. */
export function heads(events: readonly CommentEvent[]): string[] {
  const seen = new Set(events.flatMap((event) => event.seen));
  return events
    .filter((event) => !seen.has(event.id))
    .map((event) => event.id)
    .sort();
}

/** The events that the author of an event had seen, directly or through the events those had seen. */
function pasts(events: readonly CommentEvent[]): (id: string) => ReadonlySet<string> {
  const byId = new Map(events.map((event) => [event.id, event]));
  const cache = new Map<string, ReadonlySet<string>>();
  return (id) => {
    const known = cache.get(id);
    if (known) return known;
    const past = new Set<string>();
    const open = [...(byId.get(id)?.seen ?? [])];
    for (let next = open.pop(); next !== undefined; next = open.pop()) {
      if (past.has(next)) continue;
      past.add(next);
      open.push(...(byId.get(next)?.seen ?? []));
    }
    cache.set(id, past);
    return past;
  };
}

/** Of events that change the same thing: those that no other of them had seen, oldest first. */
function latest(
  events: readonly CommentEvent[],
  past: (id: string) => ReadonlySet<string>,
): CommentEvent[] {
  return events.filter(
    (event) => !events.some((other) => other.id !== event.id && past(other.id).has(event.id)),
  );
}

/**
 * The thread of the events of one folder, or `undefined` while its first comment is missing (a merge that is
 * not complete, or a file that cannot be read).
 */
export function reduceThread(
  id: string,
  events: readonly CommentEvent[],
): CommentThread | undefined {
  const sorted = [...new Map(events.map((event) => [event.id, event])).values()].sort(
    compareEvents,
  );
  const root = sorted.find((event) => event.id === id && event.kind === 'comment');
  if (!root?.anchor) return undefined;
  const past = pasts(sorted);
  const written = [root, ...sorted.filter((event) => event.kind === 'reply')];

  const messages = written.map((start): CommentMessage => {
    const changes = sorted.filter((event) => event.target === start.id);
    const edits = changes.filter((event) => event.kind === 'edit');
    const deleted = changes.some((event) => event.kind === 'delete');
    const newest = latest(edits, past);
    const current = newest[newest.length - 1] ?? start;
    const history = [start, ...edits].map((event) => ({
      id: event.id,
      at: event.at,
      author: event.author,
      text: event.text ?? '',
    }));
    return {
      id: start.id,
      at: start.at,
      author: start.author,
      text: deleted ? '' : (current.text ?? ''),
      deleted,
      edited: !deleted && edits.length > 0,
      conflict: !deleted && new Set(newest.map((event) => event.text)).size > 1,
      history,
    };
  });

  const states = latest(
    sorted.filter((event) => event.kind === 'resolve' || event.kind === 'reopen'),
    past,
  );
  const state = states[states.length - 1];
  // A reply written without having seen the resolve, and not seen by the one who resolved, reopens.
  const resolved =
    state?.kind === 'resolve' &&
    !written.some(
      (reply) =>
        reply.id !== root.id &&
        !messages.find((message) => message.id === reply.id)?.deleted &&
        !past(state.id).has(reply.id) &&
        !past(reply.id).has(state.id),
    );
  return {
    id,
    anchor: root.anchor,
    status: resolved ? 'resolved' : 'open',
    resolvedBy: resolved ? state.author : null,
    messages,
    deleted: messages.every((message) => message.deleted),
    createdAt: root.at,
    updatedAt: (sorted[sorted.length - 1] ?? root).at,
  };
}
