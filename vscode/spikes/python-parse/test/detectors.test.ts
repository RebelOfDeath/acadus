import { beforeAll, describe, expect, it } from 'vitest';
import { NaiveRegexDetector } from '../src/naiveRegexDetector.js';
import { RegexDetector } from '../src/regexDetector.js';
import type { Detector } from '../src/rules.js';
import { TreeSitterDetector } from '../src/treeSitterDetector.js';
import { grammarWasm, runtimeWasm } from '../src/wasmPaths.js';
import { CASES } from './cases.js';

/** Cases a backend is known to get wrong; the test checks the list is exact, so docs/spikes/python-parse.md cannot drift. */
const KNOWN_FAILURES: Record<string, string[]> = {
  'tree-sitter': [],
  regex: ['f-string with nested same-type quotes (Python 3.12)'],
  'naive-regex': [
    'f-string with nested same-type quotes (Python 3.12)',
    'triple-quoted path',
    'adjacent literals are one string',
    'percent formatting and str.format are not literals',
    'conditional expression is not a literal',
    'path literal after a variable argument',
    'call inside a comment',
    'call inside a string',
    'call inside a docstring',
    'call inside a triple-quoted string assigned to a name',
    'multi-line call with a comment between arguments',
    'method chain over several lines starts at the first name',
    'definition is not a call',
    'os.path.join with a bare file name',
    'Path with a directory variable and a file literal',
    'tab indentation and a backslash continuation',
    'dict argument before the path literal',
    'generator and unpacking arguments are not literals',
  ],
};

const backends: { name: string; make: () => Promise<Detector> }[] = [
  { name: 'tree-sitter', make: () => TreeSitterDetector.create({ runtimeWasm, grammarWasm }) },
  { name: 'regex', make: async () => new RegexDetector() },
  { name: 'naive-regex', make: async () => new NaiveRegexDetector() },
];

for (const { name, make } of backends) {
  describe(`PythonArtifactHeuristics cases: ${name}`, () => {
    let detector: Detector;
    beforeAll(async () => {
      detector = await make();
    });

    const known = new Set(KNOWN_FAILURES[name]);
    for (const c of CASES) {
      const check = () => expect(detector.detect(c.source)).toEqual(c.expected);
      if (known.has(c.name)) it.fails(`${c.name} (known failure)`, check);
      else it(c.name, check);
    }
  });
}
