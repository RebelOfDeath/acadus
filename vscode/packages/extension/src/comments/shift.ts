import * as vscode from 'vscode';

interface Point {
  readonly line: number;
  readonly character: number;
}

function compare(a: Point, b: Point): number {
  return a.line - b.line || a.character - b.character;
}

/** Where the text that `change` put in ends. */
function insertedEnd(change: vscode.TextDocumentContentChangeEvent): Point {
  const lines = change.text.split('\n');
  const { start } = change.range;
  const last = lines[lines.length - 1]?.length ?? 0;
  return lines.length === 1
    ? { line: start.line, character: start.character + last }
    : { line: start.line + lines.length - 1, character: last };
}

/**
 * `point` after `change`. What is typed right before a range pushes it along, and what is typed right behind
 * it stays outside.
 */
function shift(
  point: Point,
  change: vscode.TextDocumentContentChangeEvent,
  isStart: boolean,
): Point {
  const { start, end } = change.range;
  const after = insertedEnd(change);
  const behind = compare(point, end);
  const replaced = compare(start, end) !== 0;
  if (behind > 0 || (behind === 0 && (isStart || replaced))) {
    return point.line === end.line
      ? { line: after.line, character: after.character + point.character - end.character }
      : { line: point.line + after.line - end.line, character: point.character };
  }
  if (compare(point, start) <= 0) return point;
  return isStart ? start : after;
}

/** `range` after the edits of one change event, which are listed from the end of the document to its start. */
export function shiftRange(
  range: vscode.Range,
  changes: readonly vscode.TextDocumentContentChangeEvent[],
): vscode.Range {
  let from: Point = range.start;
  let to: Point = range.end;
  for (const change of changes) {
    from = shift(from, change, true);
    to = shift(to, change, false);
  }
  if (compare(from, to) > 0) from = to;
  return new vscode.Range(from.line, from.character, to.line, to.character);
}
