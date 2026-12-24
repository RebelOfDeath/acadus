import { type CommentAuthor, findLinks, type LocatedThread } from '@acadus/core';

/**
 * How comment threads read in the editor. The text of a comment comes from co-authors and agents, so it is
 * escaped as a whole: only the links that Acadus recognizes become links, and only one command may run.
 */
export const OPEN_LINK_COMMAND = 'acadus.comments.openLink';

/** `text` as Markdown that shows these characters and nothing else. */
export function escapeMarkdown(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      line
        .replace(/[!-/:-@[-`{-~]/g, '\\$&')
        // Leading white space would make a code block.
        .replace(/^[ \t]+/, (space) => '&nbsp;'.repeat(space.length)),
    )
    .join('  \n');
}

/** Encoded for the parentheses of a Markdown link. */
function inLink(value: string): string {
  return value.replaceAll('(', '%28').replaceAll(')', '%29');
}

/** The body of a message; `root` is the project folder, which the link command gets. */
export function commentMarkdown(text: string, root: string): string {
  let markdown = '';
  let at = 0;
  for (const link of findLinks(text)) {
    const label = escapeMarkdown(text.slice(link.start, link.end));
    const address =
      link.kind === 'web'
        ? inLink(encodeURI(decodeSafely(link.target)))
        : `command:${OPEN_LINK_COMMAND}?${inLink(
            encodeURIComponent(JSON.stringify([root, link.kind, link.target, link.line])),
          )}`;
    markdown += `${escapeMarkdown(text.slice(at, link.start))}[${label}](${address})`;
    at = link.end;
  }
  return markdown + escapeMarkdown(text.slice(at));
}

function decodeSafely(address: string): string {
  try {
    return decodeURI(address);
  } catch {
    return address;
  }
}

export function authorLabel(author: CommentAuthor): string {
  return author.agent ? `${author.name} (agent)` : author.name;
}

function shorten(text: string, length: number): string {
  return text.length <= length ? text : `${text.slice(0, length - 1)}…`;
}

/** The title of a thread: what became of its text, and who resolved it. */
export function threadLabel(thread: LocatedThread): string {
  const parts: string[] = [];
  if (thread.place === null) parts.push(`Text removed: “${shorten(thread.anchor.quote, 80)}”`);
  else if (thread.place.current !== null) {
    parts.push(`Text changed. The comment was on “${shorten(thread.anchor.quote, 300)}”`);
  }
  if (thread.resolvedBy) parts.push(`Resolved by ${authorLabel(thread.resolvedBy)}`);
  return parts.length > 0 ? parts.join('. ') : `On “${shorten(thread.anchor.quote, 80)}”`;
}
