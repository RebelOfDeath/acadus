import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestWorkspace, sourceResources } from '../../src/testing';
import {
  type ArtifactCandidate,
  decodeLiteral,
  fromRawCall,
  MAX_PYTHON_SOURCE_LENGTH,
  type PythonArtifactDetector,
  PythonArtifactHeuristicsKey,
  registerPythonServices,
  TreeSitterDetector,
} from '../../src/python';
import { CASES } from './cases';

/** Ported from the table of the spike (`spikes/python-parse/test/cases.ts`); there is no Kotlin test (PRV-19). */

const resources = sourceResources();
const wasm = {
  runtimeWasm: resources.path('python/web-tree-sitter.wasm'),
  grammarWasm: resources.path('python/tree-sitter-python.wasm'),
};

const withoutRange = (candidates: ArtifactCandidate[]) =>
  candidates.map(({ range: _range, ...rest }) => rest);

describe('PythonArtifactHeuristics cases (tree-sitter)', () => {
  let detector: PythonArtifactDetector;
  beforeAll(async () => {
    detector = await TreeSitterDetector.create(wasm);
  });

  it('has the 68 cases of the spike', () => {
    expect(CASES).toHaveLength(68);
  });

  for (const c of CASES) {
    it(c.name, () => {
      expect(withoutRange(detector.detect(c.source))).toEqual(c.expected);
    });
  }

  it('PRV-19 acceptance snippets', () => {
    const detect = (source: string) => withoutRange(detector.detect(source));
    expect(detect('plt.savefig("figures/a.png")')).toEqual([
      { kind: 'figure', path: 'figures/a.png', suggestedId: 'fig_a', line: 1 },
    ]);
    expect(detect('df.to_csv("results/r.csv")')).toEqual([
      { kind: 'value', path: 'results/r.csv', suggestedId: 'r', line: 1 },
    ]);
    expect(detect('np.save("x.npy", a)')).toEqual([]);
    expect(detect('fig.savefig("/tmp/a.png")')).toEqual([]);
    expect(detect('open("notes.txt", "w").write(s)')).toEqual([
      { kind: 'value', path: 'notes.txt', suggestedId: 'notes', line: 1 },
    ]);
  });

  it('reports the range of the whole call, in zero-based lines and UTF-16 columns', () => {
    const source = 'x = 1\nfoo = plt.savefig(\n    "a.png",\n)\ny = "ü" + df.to_csv("b.csv")\n';
    const found = detector.detect(source);
    expect(found.map((c) => c.range)).toEqual([
      { start: { line: 1, character: 6 }, end: { line: 3, character: 1 } },
      { start: { line: 4, character: 10 }, end: { line: 4, character: 28 } },
    ]);
    expect(found.map((c) => c.line)).toEqual([2, 5]);
  });

  it('finds a literal in source with an astral character before it', () => {
    const found = detector.detect('s = "😀"; plt.savefig("a.png")\n');
    expect(found).toHaveLength(1);
    expect(found[0]!.range.start.character).toBe(10);
  });

  describe('candidateAt (the Declare Artifact intention, PRV-18)', () => {
    const source =
      'import matplotlib.pyplot as plt\nplt.savefig("figures/loss.png", dpi=300)\nprint("x")\n';
    const at = (line: number, character: number) =>
      detector.candidateAt(source, { line, character });

    it('finds the call when the caret is on the callee, the literal or a keyword argument', () => {
      expect(at(1, 2)?.suggestedId).toBe('fig_loss'); // on `plt`
      expect(at(1, 8)?.suggestedId).toBe('fig_loss'); // on `savefig`
      expect(at(1, 20)?.suggestedId).toBe('fig_loss'); // inside the literal
      expect(at(1, 33)?.suggestedId).toBe('fig_loss'); // on `dpi`
      expect(at(1, 12)?.suggestedId).toBe('fig_loss'); // on the opening parenthesis
    });

    it('finds nothing on a call that is no candidate and on a line without a call', () => {
      expect(at(2, 2)).toBeNull(); // print("x")
      expect(at(0, 3)).toBeNull(); // the import
    });

    it('takes the nearest enclosing call only', () => {
      const nested = 'save("a.png", other("b.csv"))\nother2(save("c.png"))\n';
      expect(detector.candidateAt(nested, { line: 0, character: 22 })?.path).toBe('b.csv');
      expect(detector.candidateAt(nested, { line: 0, character: 5 })?.path).toBe('a.png');
      // The nearest call of the position inside the literal "c.png" is save(...), which is a candidate.
      expect(detector.candidateAt(nested, { line: 1, character: 14 })?.path).toBe('c.png');
      // The nearest call of a position on `other2` is other2(...), which has no literal: no climbing to an outer one.
      expect(detector.candidateAt('f(g(x))', { line: 0, character: 2 })).toBeNull();
    });
  });
});

describe('the rules without a parser', () => {
  const call = (calleeName: string | null, firstStringArg: string | null) =>
    fromRawCall({
      calleeName,
      firstStringArg,
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
    });

  it('needs a callee name and a literal', () => {
    expect(call(null, 'a.png')).toBeNull();
    expect(call('f', null)).toBeNull();
  });

  it('refuses absolute and parent-relative paths and unknown or missing extensions', () => {
    for (const path of ['/a.png', '../a.png', 'a.npy', 'a', 'dir/', 'a.']) {
      expect(call('savefig', path), path).toBeNull();
    }
  });

  it('lets the callee decide only where callee and extension disagree', () => {
    expect(call('savefig', 'a.csv')?.kind).toBe('value');
    expect(call('to_csv', 'a.png')?.kind).toBe('figure');
    expect(call('savefig', 'a.png')?.kind).toBe('figure');
    expect(call('whatever', 'a.json')?.kind).toBe('value');
  });

  it('derives the id from the part after the last slash and before the last dot', () => {
    expect(call('f', 'a/b.c/d.e.png')?.suggestedId).toBe('fig_d.e');
    expect(call('f', 'a\\b.png')?.suggestedId).toBe('fig_a\\b');
    expect(call('f', 'out.json')?.suggestedId).toBe('out');
  });
});

describe('decodeLiteral', () => {
  it('keeps raw strings and decodes escapes in the others', () => {
    expect(decodeLiteral('"a\\\\b"')).toBe('a\\b');
    expect(decodeLiteral('r"a\\b"')).toBe('a\\b');
    expect(decodeLiteral("'it\\'s'")).toBe("it's");
    expect(decodeLiteral('"""x"""')).toBe('x');
    expect(decodeLiteral('"a\\x41\\u00e9\\n"')).toBe('aAé\n');
    expect(decodeLiteral('f"{a}.png"')).toBe('{a}.png');
    expect(decodeLiteral('"a\\\nb"')).toBe('ab');
  });
});

describe('the service', () => {
  it('loads the parser on first use from the bundled files and answers', async () => {
    const { workspace } = createTestWorkspace({
      platform: { resources },
      registrations: [registerPythonServices],
    });
    const service = workspace.get(PythonArtifactHeuristicsKey);
    const found = await service.candidatesInFile('plt.savefig("figures/a.png")\n');
    expect(found.map((c) => c.suggestedId)).toEqual(['fig_a']);
    expect(
      await service.candidateAt('plt.savefig("a.png")', { line: 0, character: 3 }),
    ).toMatchObject({
      path: 'a.png',
    });
    workspace.dispose();
  });

  it('skips a source above the size limit and says so', async () => {
    const { workspace, platform } = createTestWorkspace({
      platform: { resources },
      registrations: [registerPythonServices],
    });
    const service = workspace.get(PythonArtifactHeuristicsKey);
    expect(await service.candidatesInFile('#'.repeat(MAX_PYTHON_SOURCE_LENGTH + 1))).toEqual([]);
    expect(platform.log.entries.some((m) => m.level === 'warn')).toBe(true);
    workspace.dispose();
  });

  it('tries again after a start that failed', async () => {
    const { workspace } = createTestWorkspace({
      platform: {
        resources: {
          ...resources,
          path: () => '/no/such/file.wasm',
        } as unknown as typeof resources,
      },
      registrations: [registerPythonServices],
    });
    const service = workspace.get(PythonArtifactHeuristicsKey);
    await expect(service.candidatesInFile('x')).rejects.toThrow();
    await expect(service.candidatesInFile('x')).rejects.toThrow();
  });
});

describe('the bundled WebAssembly files', () => {
  it('are the files of the installed npm packages', () => {
    const same = (copy: string, installed: string) =>
      expect(readFileSync(resources.path(copy)).equals(readFileSync(installed)), copy).toBe(true);
    same('python/web-tree-sitter.wasm', require.resolve('web-tree-sitter/web-tree-sitter.wasm'));
    same(
      'python/tree-sitter-python.wasm',
      require.resolve('tree-sitter-python/tree-sitter-python.wasm'),
    );
  });
});
