import { z } from 'zod';
import type { JsonValue } from '../model/json';

/** The outcome of {@link safeParse}: the value, or readable problems with their paths. */
export type ParseOutcome<T> = { ok: true; value: T } | { ok: false; issues: string[] };

/** `producers[2].artifacts[0].kind` from a zod issue path; the empty path is `(root)`. */
export function formatIssuePath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return '(root)';
  let text = '';
  for (const segment of path) {
    if (typeof segment === 'number') text += `[${segment}]`;
    else text += text.length === 0 ? String(segment) : `.${String(segment)}`;
  }
  return text;
}

/**
 * One readable line per issue. For a failed union the problems of the branch with the fewest issues
 * are reported (the branch the input was closest to), instead of zod's bare "Invalid input".
 */
export function describeIssues(
  issues: readonly z.core.$ZodIssue[],
  prefix: readonly PropertyKey[] = [],
): string[] {
  const lines: string[] = [];
  for (const issue of issues) {
    const path = [...prefix, ...issue.path];
    if (issue.code === 'invalid_union' && issue.errors.length > 0) {
      const closest = issue.errors.reduce((best, next) =>
        next.length < best.length ? next : best,
      );
      lines.push(...describeIssues(closest, path));
    } else {
      lines.push(`${formatIssuePath(path)}: ${issue.message}`);
    }
  }
  return lines;
}

/**
 * Parses `input` with `schema` and returns either the value or one readable line per problem, such as
 * `producers[1].artifacts[0].kind: Invalid option: expected one of "figure"|"value"`. Never throws.
 */
export function safeParse<S extends z.ZodType>(
  schema: S,
  input: unknown,
): ParseOutcome<z.output<S>> {
  const result = schema.safeParse(input);
  if (result.success) return { ok: true, value: result.data };
  return { ok: false, issues: describeIssues(result.error.issues) };
}

/** Any JSON value. */
export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

/** A JSON object. */
export const jsonObjectSchema = z.record(z.string(), jsonValueSchema);

/**
 * A copy of `raw` without the keys whose value is JSON `null`, as Kotlin's run record reader treats
 * them ("a reader treats a JSON `null` like an absent key"). Keys in `keep` stay even when null.
 * Anything that is not a plain object comes back unchanged so the schema can report it.
 */
export function dropNullKeys(raw: unknown, keep: readonly string[] = []): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value !== null || keep.includes(key)) out[key] = value;
  }
  return out;
}

/** `sha256:` plus 64 lower-case hex digits. */
export const SHA256_HASH = /^sha256:[0-9a-f]{64}$/;
/** A full git object id (40 or 64 lower-case hex digits). */
export const GIT_COMMIT = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
/** The id pattern of acadus-kb ideas (`idea-<words>-<6 characters>`). */
export const IDEA_ID = /^idea-[a-z0-9-]+-[a-z2-7]{6}$/;
/** The id pattern of acadus-kb knowledge bases (`kb-` and 26 Crockford base32 characters). */
export const KB_ID = /^kb-[0-9a-hjkmnp-tv-z]{26}$/;
