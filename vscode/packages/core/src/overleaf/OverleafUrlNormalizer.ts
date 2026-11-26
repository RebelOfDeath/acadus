const HOST = 'git.overleaf.com';

/** Kotlin's `substringAfter(delimiter, missingDelimiterValue)`: the text after the first occurrence. */
function substringAfter(text: string, delimiter: string, missing: string): string {
  const index = text.indexOf(delimiter);
  return index < 0 ? missing : text.slice(index + delimiter.length);
}

/** Kotlin's `substringBefore(delimiter)`: the text before the first occurrence, or all of it. */
function substringBefore(text: string, delimiter: string): string {
  const index = text.indexOf(delimiter);
  return index < 0 ? text : text.slice(0, index);
}

function removeSuffix(text: string, suffix: string): string {
  return text.endsWith(suffix) ? text.slice(0, text.length - suffix.length) : text;
}

/**
 * Overleaf's git URL is project specific, but people paste it in several shapes: the full
 * `https://git.overleaf.com/<project_id>`, the bare project id, or `https://git@git.overleaf.com/<project_id>`.
 * All three normalize to the first form, which is what tokens are keyed by and what git needs.
 * Kotlin: `OverleafUrlNormalizer.normalize`.
 *
 * User info (`user:token@`) is dropped up to the first `@` after the scheme, as the Kotlin code does
 * (the parity text says "last"; the code is the reference).
 */
export function normalizeOverleafUrl(input: string): string {
  const trimmed = removeSuffix(removeSuffix(input.trim(), '/'), '.git');
  if (trimmed.trim() === '') return trimmed;

  if (!trimmed.includes('/') && !trimmed.includes(':')) return `https://${HOST}/${trimmed}`;

  const withoutScheme = substringAfter(trimmed, '://', trimmed);
  const withoutUserInfo = substringAfter(withoutScheme, '@', withoutScheme);
  return `https://${withoutUserInfo}`;
}

/**
 * The token of a pasted `https://git:<token>@git.overleaf.com/<project_id>` URL, which
 * {@link normalizeOverleafUrl} strips so it never lands in a setting. `undefined` when the URL has none.
 * Kotlin: `OverleafUrlNormalizer.embeddedToken`.
 */
export function embeddedOverleafToken(input: string): string | undefined {
  const authority = substringBefore(substringAfter(input.trim(), '://', ''), '/');
  if (!authority.includes('@')) return undefined;
  const token = substringAfter(substringBefore(authority, '@'), ':', '');
  return token.trim() === '' ? undefined : token;
}

const USER_INFO = /(\w+:\/\/)[^/@\s]+@/g;

/** Replace any `scheme://user@` in `text` with `scheme://`, so a token in a stored URL cannot reach an error message. */
export function redactUserInfo(text: string): string {
  return text.replace(USER_INFO, '$1');
}

/**
 * The remote URL the sync uses for a stored setting value. A bare project id and an `http(s)` form are
 * normalized (so a pasted form in settings JSON works); anything else, such as a `file://` path to a local
 * repository, is used as written, because normalizing it would break it.
 */
export function effectiveOverleafUrl(stored: string): string {
  const trimmed = stored.trim();
  if (trimmed === '') return '';
  const bareId = !trimmed.includes('/') && !trimmed.includes(':');
  return bareId || /^https?:\/\//i.test(trimmed) ? normalizeOverleafUrl(trimmed) : trimmed;
}
