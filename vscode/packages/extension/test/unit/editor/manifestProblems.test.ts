import { describe, expect, it } from 'vitest';
import { locateProblem } from '../../../src/editor/manifestProblems';

const TEXT = `version: 1
producers:
  - id: train
    script: scripts/train.py
    artifacts:
      - id: acc
        kind: value
      - {id: "fig", kind: figure, path: f.pdf}
`;

describe('locateProblem', () => {
  it('puts a problem on the id it names', () => {
    expect(locateProblem(TEXT, "Artifact 'acc' missing 'path'")).toEqual({
      start: { line: 5, character: 12 },
      end: { line: 5, character: 15 },
    });
    expect(locateProblem(TEXT, "Duplicate producer id: 'train'").start).toEqual({
      line: 2,
      character: 10,
    });
  });

  it('finds an id inside a flow map and one in quotes', () => {
    const range = locateProblem(TEXT, "Artifact 'fig' missing 'path'");
    expect(range.start.line).toBe(7);
    expect(TEXT.split('\n')[7]?.slice(range.start.character, range.end.character)).toBe('fig');
  });

  it('goes to the first line when the message names nothing or the file lacks it', () => {
    const first = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
    expect(locateProblem(TEXT, 'Unsupported manifest version: 3')).toEqual(first);
    expect(locateProblem(TEXT, "Artifact 'ghost' missing 'path'")).toEqual(first);
    expect(locateProblem('', "Artifact 'a' missing 'path'")).toEqual(first);
  });

  it('works with CRLF text', () => {
    const range = locateProblem(TEXT.replaceAll('\n', '\r\n'), "Artifact 'acc' missing 'path'");
    expect(range.start).toEqual({ line: 5, character: 12 });
  });
});
