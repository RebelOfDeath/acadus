import { createTestWorkspace } from '@acadus/core/testing';
import { describe, expect, it } from 'vitest';
import { buildIssues, groupIssues, type Issue } from '../../../src/views/model/issues';
import { artifactTarget, positionFromOffset } from '../../../src/views/model/navigation';
import { buildProvenance, countProject } from '../../../src/views/model/provenance';
import { artifact, binding, producer, snapshot } from './fixtures';

describe('buildProvenance', () => {
  const iris = snapshot({
    producers: [
      producer('train', {
        inputs: ['data/iris.csv', 'src/**/*.py'],
        artifacts: [
          artifact('acc', { path: 'results/acc.json' }),
          artifact('fig_loss', { kind: 'figure', path: 'figures/loss.pdf' }),
        ],
      }),
      producer('shell', { script: '', run: { kind: 'command', argv: ['make', 'all'] } }),
    ],
    bindings: [
      binding('acc', 'paper/main.tex', 120),
      binding('acc', 'paper/main.tex', 400),
      binding('acc', 'paper/appendix.tex', 8),
    ],
    stale: [{ artifactId: 'acc', reason: 'INPUT_CHANGED' }],
  });

  it('lists producers with their inputs group and artifacts, producers open and the rest folded', () => {
    const tree = buildProvenance(iris);
    expect(tree.map((n) => [n.id, n.expanded])).toEqual([
      ['producer:train', true],
      ['producer:shell', true],
    ]);
    const train = tree[0]!;
    expect(train.children.map((n) => [n.kind, n.label])).toEqual([
      ['inputs', 'Inputs'],
      ['artifact', 'acc'],
      ['artifact', 'fig_loss'],
    ]);
    expect(train.children[0]?.children.map((n) => n.label)).toEqual([
      'data/iris.csv',
      'src/**/*.py',
    ]);
    expect(train.children.every((n) => !n.expanded)).toBe(true);
  });

  it('shows the run summary of a producer: the script, or the command of a command producer', () => {
    const tree = buildProvenance(iris);
    expect(tree[0]?.description).toBe('scripts/train.py');
    expect(tree[1]?.description).toBe('make all');
    expect(tree[1]?.isCommand).toBe(true);
    expect(tree[1]?.path).toBeUndefined();
  });

  it('describes an artifact with its kind and path, and the lower-case stale reason', () => {
    const acc = buildProvenance(iris)[0]?.children[1];
    expect(acc?.description).toBe('value, results/acc.json  input changed');
    expect(acc?.freshness).toBe('stale');
    const fig = buildProvenance(iris)[0]?.children[2];
    expect(fig?.description).toBe('figure, figures/loss.pdf');
    expect(fig?.freshness).toBe('fresh');
  });

  it('shows one "used in" node per manuscript file, at the first binding offset', () => {
    const acc = buildProvenance(iris)[0]?.children[1];
    expect(acc?.children.map((n) => [n.label, n.offset])).toEqual([
      ['used in paper/main.tex', 120],
      ['used in paper/appendix.tex', 8],
    ]);
  });

  it('gives every node a unique stable id', () => {
    const ids: string[] = [];
    const walk = (nodes: ReturnType<typeof buildProvenance>) =>
      nodes.forEach((n) => {
        ids.push(n.id);
        walk([...n.children]);
      });
    walk(buildProvenance(iris));
    expect(new Set(ids).size).toBe(ids.length);
    expect(buildProvenance(iris).map((n) => n.id)).toEqual(buildProvenance(iris).map((n) => n.id));
  });

  it('is empty for a project without producers', () => {
    expect(buildProvenance(snapshot())).toEqual([]);
  });

  it('counts producers, artifacts and bindings', () => {
    expect(countProject(iris)).toEqual({ producers: 2, artifacts: 2, bindings: 3 });
  });

  it('treats an artifact with the reason NONE as fresh', () => {
    const fresh = snapshot({
      producers: [producer('p', { artifacts: [artifact('a')] })],
      stale: [{ artifactId: 'a', reason: 'NONE' }],
    });
    expect(buildProvenance(fresh)[0]?.children[0]?.freshness).toBe('fresh');
  });
});

describe('buildIssues', () => {
  it('orders problems, stale artifacts, unknown ids, then unused artifacts', () => {
    const issues = buildIssues(
      snapshot({
        producers: [
          producer('p', { artifacts: [artifact('used'), artifact('unused'), artifact('old')] }),
        ],
        bindings: [binding('used'), binding('ghost', 'paper/a.tex', 3), binding('old')],
        stale: [{ artifactId: 'old', reason: 'OUTPUT_MISSING' }],
        problems: [
          { message: 'Duplicate artifact id x', path: '.acadus/manifest.yaml' },
          { message: 'Unreadable run record' },
        ],
      }),
    );
    expect(issues.map((i) => [i.kind, i.severity, i.label])).toEqual([
      ['problem', 'error', 'Duplicate artifact id x (.acadus/manifest.yaml)'],
      ['problem', 'error', 'Unreadable run record'],
      ['stale', 'warning', 'old'],
      ['unknown-id', 'error', 'ghost'],
      ['unbound', 'information', 'unused'],
    ]);
    expect(issues[2]).toMatchObject({
      description: 'Output file missing',
      producerId: 'p',
      artifactId: 'old',
    });
    expect(issues[3]).toMatchObject({
      description: 'used in paper/a.tex, but not declared in the manifest',
      path: 'paper/a.tex',
      offset: 3,
    });
    expect(issues[4]?.description).toBe('declared, but nothing in the manuscript uses it');
  });

  it('lists an unknown id once per file and again for another file', () => {
    const issues = buildIssues(
      snapshot({
        bindings: [
          binding('ghost', 'a.tex', 1),
          binding('ghost', 'a.tex', 9),
          binding('ghost', 'b.tex', 2),
        ],
      }),
    );
    expect(issues.filter((i) => i.kind === 'unknown-id').map((i) => i.path)).toEqual([
      'a.tex',
      'b.tex',
    ]);
  });

  it('is empty when everything is up to date', () => {
    expect(
      buildIssues(
        snapshot({
          producers: [producer('p', { artifacts: [artifact('a')] })],
          bindings: [binding('a')],
        }),
      ),
    ).toEqual([]);
  });

  it('skips a stale status whose reason is NONE', () => {
    const issues = buildIssues(
      snapshot({
        producers: [producer('p', { artifacts: [artifact('a')] })],
        bindings: [binding('a')],
        stale: [{ artifactId: 'a', reason: 'NONE' }],
      }),
    );
    expect(issues).toEqual([]);
  });

  it('gives each issue a unique id even for repeated problem messages', () => {
    const issues = buildIssues(snapshot({ problems: [{ message: 'Same' }, { message: 'Same' }] }));
    expect(new Set(issues.map((i) => i.id)).size).toBe(2);
  });
});

describe('artifactTarget', () => {
  const graph = snapshot({
    producers: [producer('p', { artifacts: [artifact('acc', { path: 'results/acc.json' })] })],
    bindings: [binding('acc', 'paper/gone.tex', 5), binding('acc', 'paper/main.tex', 77)],
  }).graph;

  it('opens the first binding whose file exists', async () => {
    const { workspace } = createTestWorkspace({
      files: { '/project/paper/main.tex': 'x', '/project/results/acc.json': '{}' },
    });
    expect(await artifactTarget(workspace, graph, 'acc')).toEqual({
      path: 'paper/main.tex',
      offset: 77,
    });
  });

  it('falls back to the output file, then the producer script', async () => {
    const withOutput = createTestWorkspace({
      files: { '/project/results/acc.json': '{}', '/project/scripts/p.py': '#' },
    });
    expect(await artifactTarget(withOutput.workspace, graph, 'acc')).toEqual({
      path: 'results/acc.json',
    });
    const scriptOnly = createTestWorkspace({ files: { '/project/scripts/p.py': '#' } });
    expect(await artifactTarget(scriptOnly.workspace, graph, 'acc')).toEqual({
      path: 'scripts/p.py',
    });
  });

  it('is undefined when nothing exists or the artifact is unknown', async () => {
    const empty = createTestWorkspace({ files: {} });
    expect(await artifactTarget(empty.workspace, graph, 'acc')).toBeUndefined();
    expect(await artifactTarget(empty.workspace, graph, 'nope')).toBeUndefined();
  });

  it('does not open a directory with the name of a file', async () => {
    const { workspace } = createTestWorkspace({
      files: { '/project/paper/main.tex/inner.txt': 'x' },
    });
    expect(await artifactTarget(workspace, graph, 'acc')).toBeUndefined();
  });
});

describe('positionFromOffset', () => {
  it('counts lines and columns in plain text', () => {
    const text = 'ab\ncde\nf';
    expect(positionFromOffset(text, 0)).toEqual({ line: 0, character: 0 });
    expect(positionFromOffset(text, 4)).toEqual({ line: 1, character: 1 });
    expect(positionFromOffset(text, 7)).toEqual({ line: 2, character: 0 });
  });

  it('reads an offset against text with every CRLF counted as one character (decision L10)', () => {
    const text = 'ab\r\ncde\r\nf';
    // Normalised text is "ab\ncde\nf": offset 4 is the "d".
    expect(positionFromOffset(text, 4)).toEqual({ line: 1, character: 1 });
    expect(positionFromOffset(text, 7)).toEqual({ line: 2, character: 0 });
  });

  it('treats a lone carriage return as a line end and clamps past the end', () => {
    expect(positionFromOffset('a\rb', 2)).toEqual({ line: 1, character: 0 });
    expect(positionFromOffset('ab', 99)).toEqual({ line: 0, character: 2 });
    expect(positionFromOffset('', 5)).toEqual({ line: 0, character: 0 });
  });

  it('counts UTF-16 code units, as the bindings do', () => {
    expect(positionFromOffset('\u{1F600}x', 3)).toEqual({ line: 0, character: 3 });
  });
});

describe('groupIssues', () => {
  const stale = (artifactId: string, producerId: string, description = 'Input changed'): Issue => ({
    id: `stale:${artifactId}`,
    kind: 'stale',
    severity: 'warning',
    label: artifactId,
    description,
    artifactId,
    producerId,
  });
  const problem: Issue = {
    id: 'problem:0',
    kind: 'problem',
    severity: 'error',
    label: 'bad manifest',
    description: '',
  };

  it('folds two or more stale results of a producer into one row in place of the first', () => {
    const rows = groupIssues([problem, stale('a', 'eda'), stale('b', 'train'), stale('c', 'eda')]);
    expect(rows.map((row) => row.id)).toEqual(['problem:0', 'stale-group:eda', 'stale:b']);
    const group = rows[1];
    expect(group?.kind).toBe('group');
    if (group?.kind !== 'group') return;
    expect(group.producerId).toBe('eda');
    expect(group.description).toBe('2 results stale, input changed');
    expect(group.issues.map((issue) => issue.id)).toEqual(['stale:a', 'stale:c']);
  });

  it('names no reason when the results of a group are stale for different reasons', () => {
    const rows = groupIssues([stale('a', 'eda'), stale('b', 'eda', 'Never produced')]);
    expect(rows[0]?.description).toBe('2 results stale');
  });

  it('leaves a single stale result as its own row', () => {
    expect(groupIssues([stale('a', 'eda')]).map((row) => row.id)).toEqual(['stale:a']);
  });
});
