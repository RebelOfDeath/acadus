import type { Statement } from '@tikz-editor/core/ast/types';

/** A brace, or a comment or escaped character that hides one. */
const BRACE = /\\[\s\S]|%.*|[{}]/g;
const SCOPE = /\\(begin|end)\{scope\}/g;

/** The `{` still open at each of `offsets`, which are in ascending order. */
function openAt(source: string, offsets: readonly number[]): string[] {
  const open: number[] = [];
  const found: string[] = [];
  const tokens = source.matchAll(BRACE);
  let token = tokens.next();
  for (const offset of offsets) {
    for (; !token.done && token.value.index < offset; token = tokens.next()) {
      if (token.value[0] === '{') open.push(token.value.index);
      else if (token.value[0] === '}') open.pop();
    }
    found.push(open.join());
  }
  return found;
}

/** The statement list that holds all of `ids`. */
function listOf(statements: readonly Statement[], ids: ReadonlySet<string>): Statement[] {
  if (statements.some((statement) => ids.has(statement.id))) return [...statements];
  for (const statement of statements) {
    const body = (statement as { body?: unknown }).body;
    const inner = Array.isArray(body) ? listOf(body as Statement[], ids) : [];
    if (inner.length) return inner;
  }
  return [];
}

/** Whether a scope environment holds a brace whose partner is outside it. */
function unbalancedScope(source: string): boolean {
  const braces = [...source.matchAll(BRACE)].filter((t) => t[0] === '{' || t[0] === '}');
  const open: number[] = [];
  for (const mark of source.matchAll(SCOPE)) {
    if (mark[1] === 'begin') {
      open.push(mark.index + mark[0].length);
      continue;
    }
    const from = open.pop();
    if (from === undefined) continue;
    let depth = 0;
    for (const brace of braces) {
      if (brace.index < from || brace.index >= mark.index) continue;
      depth += brace[0] === '{' ? 1 : -1;
      if (depth < 0) return true;
    }
    if (depth !== 0) return true;
  }
  return false;
}

/**
 * Whether putting the statements `ids` into a scope would pull braces apart, as for the statements in the
 * arguments of a macro such as `\alt`. The engine reads those as statements beside each other.
 */
export function groupingSplitsBraces(
  source: string,
  body: readonly Statement[],
  ids: ReadonlySet<string>,
  grouped?: string,
): boolean {
  const list = listOf(body, ids);
  const first = list.findIndex((statement) => ids.has(statement.id));
  const last = list.map((statement) => ids.has(statement.id)).lastIndexOf(true);
  const offsets = list.slice(first, last + 1).flatMap((s) => [s.span.from, s.span.to]);
  if (new Set(openAt(source, offsets)).size > 1) return true;
  return grouped !== undefined && !unbalancedScope(source) && unbalancedScope(grouped);
}
