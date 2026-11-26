import { describe, expect, it } from 'vitest';
import { ArtifactManifestParser, parseManifestYaml } from '../../src/manifest';
import { memoryProject, only, parserFor, pluginFixture, ROOT, testsManifest } from './helpers';

/** Ported from `ManifestParserTest.kt`. */

const sampleRunRecord = JSON.stringify({
  producer_id: 'train',
  script: 'scripts/train.py',
  inputs: ['data/raw.csv', 'scripts/train.py'],
  artifacts: [
    { id: 'fig_loss', kind: 'figure', path: 'figures/loss.png' },
    {
      id: 'acc',
      kind: 'value',
      path: 'results/metrics.json',
      selector: '$.accuracy',
      format: '.2%',
    },
  ],
  exit_code: 0,
  env_signature: {
    python_version: '3.11.5',
    interpreter_path: '/usr/bin/python3',
    deps_hash: 'sha256:abc123',
  },
  timestamp: '2026-06-21T10:00:00',
});

const manifestPath = '.acadus/manifest.yaml';
const ideaId = 'idea-trust-calibration-probe-k3x5q2';
const kbId = 'kb-01jb3k9x4q8m2r7t5v6w0y1z2a';

describe('ManifestParserTest', () => {
  it('testParseBasicManifest', async () => {
    const parser = parserFor({ [manifestPath]: pluginFixture('manifest', 'basic', manifestPath) });
    const result = await parser.parseManifestFile();

    expect(result.problems).toHaveLength(0);
    expect(result.producers).toHaveLength(1);
    const train = result.producers[0]!;
    expect(train.id).toBe('train');
    expect(train.script).toBe('scripts/train.py');
    expect(train.interpreter).toBe('project');
    expect(train.inputs).toEqual(['data/raw.csv', 'scripts/train.py']);
    expect(train.artifacts).toHaveLength(2);
    expect(train.artifacts[0]).toEqual({
      id: 'fig_loss',
      kind: 'figure',
      path: 'figures/loss.png',
    });
    expect(train.artifacts[0]!.selector ?? null).toBeNull();
    expect(train.artifacts[0]!.format ?? null).toBeNull();
    expect(train.artifacts[1]).toEqual({
      id: 'acc',
      kind: 'value',
      path: 'results/metrics.json',
      selector: '$.accuracy',
      format: '.2%',
    });
  });

  it('testParseRunRecords', async () => {
    const parser = parserFor({ '.acadus/runs/train-20260621.json': sampleRunRecord });
    const result = await parser.parseRunRecords();

    expect(result.problems).toHaveLength(0);
    expect(result.producers).toHaveLength(1);
    const train = result.producers[0]!;
    expect(train.id).toBe('train');
    expect(train.artifacts).toHaveLength(2);
    expect(new Set(train.artifacts.map((a) => a.id))).toEqual(new Set(['fig_loss', 'acc']));
  });

  it('testRunRecordsOverrideManifest', async () => {
    const parser = parserFor({
      [manifestPath]: pluginFixture('manifest', 'with-runs', manifestPath),
      '.acadus/runs/train-20260621.json': sampleRunRecord,
    });
    const result = await parser.parse();

    expect(result.problems).toHaveLength(0);
    expect(result.producers).toHaveLength(1);
    const train = result.producers[0]!;
    // The run record has 2 artifacts (fig_loss and acc), the manifest only 1 (fig_loss): both are listed.
    expect(train.artifacts).toHaveLength(2);
    expect(train.inputs).toEqual(['data/raw.csv', 'scripts/train.py']);
  });

  it('works on the record shipped with the with-runs fixture', async () => {
    const parser = parserFor({
      [manifestPath]: pluginFixture('manifest', 'with-runs', manifestPath),
      '.acadus/runs/train-2026-06-21T10:00:00.json': pluginFixture(
        'manifest',
        'with-runs',
        '.acadus',
        'runs',
        'train-2026-06-21T10:00:00.json',
      ),
    });
    const result = await parser.parse();
    expect(result.problems).toEqual([]);
    expect(only(result.producers).artifacts.map((a) => a.id)).toEqual(['fig_loss', 'acc']);
  });

  it('testRunRecordKeepsManifestExecutionConfigAndDeclarations', async () => {
    const parser = parserFor({
      [manifestPath]: [
        'version: 1',
        'producers:',
        '  - id: train',
        '    script: scripts/train.py',
        '    interpreter: /opt/venv/bin/python',
        '    args: [--epochs, "3"]',
        '    env: {SEED: "7"}',
        '    cwd: experiments',
        '    inputs: [data/raw.csv]',
        '    artifacts:',
        '      - id: acc',
        '        kind: value',
        '        path: results/metrics.json',
        '        selector: $.test_accuracy',
        '',
      ].join('\n'),
      // The run predates the selector change above and also declared fig_loss at runtime.
      '.acadus/runs/train-20260621.json': sampleRunRecord,
    });

    const train = (await parser.parse()).producers.at(0)!;

    expect(train.interpreter).toBe('/opt/venv/bin/python');
    expect(train.args).toEqual(['--epochs', '3']);
    expect(train.env).toEqual({ SEED: '7' });
    expect(train.cwd).toBe('experiments');
    expect(train.artifacts.find((a) => a.id === 'acc')!.selector).toBe('$.test_accuracy');
    expect(train.artifacts.map((a) => a.id)).toEqual(['acc', 'fig_loss']);
    expect(train.inputs).toEqual(['data/raw.csv', 'scripts/train.py']);
  });

  it('testDuplicateProducerIdReported', async () => {
    const parser = parserFor({
      [manifestPath]: pluginFixture('manifest', 'duplicates', manifestPath),
    });
    const result = await parser.parse();
    const problems = result.problems.filter((p) => p.message.includes('Duplicate producer id'));
    expect(problems.map((p) => p.message)).toEqual(["Duplicate producer id: 'train'"]);
    // The later one replaces the earlier in the map.
    expect(only(result.producers).script).toBe('scripts/train_v2.py');
  });

  it('testDuplicateArtifactIdReported', async () => {
    const parser = parserFor({
      [manifestPath]: pluginFixture('manifest', 'duplicate-artifacts', manifestPath),
    });
    const result = await parser.parse();
    const problems = result.problems.filter((p) => p.message.includes('Duplicate artifact id'));
    expect(problems.map((p) => p.message)).toEqual(["Duplicate artifact id: 'fig_loss'"]);
  });

  it('testAcceptanceProjectManifest', async () => {
    const parser = parserFor({
      [manifestPath]: pluginFixture('acceptance', manifestPath),
    });
    const result = await parser.parse();
    expect(result.problems).toHaveLength(0);
    expect(result.producers).toHaveLength(1);
    const train = result.producers[0]!;
    expect(train.id).toBe('train');
    expect(train.script).toBe('scripts/train.py');
    expect(train.artifacts.map((a) => a.id)).toEqual(['fig_loss', 'acc']);
  });

  it('testMissingManifestReturnsEmpty', async () => {
    const result = await parserFor().parse();
    expect(result.producers).toHaveLength(0);
    expect(result.problems).toHaveLength(0);
  });

  it('testValuesShorthandBlock', () => {
    const yaml = [
      'version: 1',
      'producers:',
      '  - id: eda',
      '    script: scripts/eda.py',
      '    inputs: [data/iris.csv]',
      '    artifacts:',
      '      - id: fig_eda',
      '        kind: figure',
      '        path: figures/eda.png',
      '    values:',
      '      path: results/eda_summary.json',
      '      artifacts:',
      '        - id: eda_n_samples',
      '          selector: "json:.n_samples"',
      '          format: "%d"',
      '        - id: eda_n_features',
      '          selector: "json:.n_features"',
      '          format: "%d"',
      '',
    ].join('\n');

    const result = parseManifestYaml(yaml, 'test.yaml');

    expect(result.problems).toHaveLength(0);
    expect(result.producers).toHaveLength(1);
    const eda = result.producers[0]!;
    expect(eda.artifacts).toHaveLength(3);
    expect(eda.artifacts.find((a) => a.id === 'eda_n_samples')).toEqual({
      id: 'eda_n_samples',
      kind: 'value',
      path: 'results/eda_summary.json',
      selector: 'json:.n_samples',
      format: '%d',
    });
  });

  it('testYamlParsingDirectly', () => {
    const yaml = [
      'version: 1',
      'producers:',
      '  - id: eval',
      '    script: scripts/eval.py',
      '    inputs: [results/metrics.json, scripts/eval.py]',
      '    artifacts:',
      '      - id: f1',
      '        kind: value',
      '        path: results/eval.json',
      '        selector: $.f1',
      '        format: ".3f"',
      '',
    ].join('\n');
    const result = parseManifestYaml(yaml, 'test.yaml');

    expect(result.problems).toHaveLength(0);
    const evaluation = only(result.producers);
    expect(evaluation.id).toBe('eval');
    expect(evaluation.script).toBe('scripts/eval.py');
    expect(evaluation.inputs).toEqual(['results/metrics.json', 'scripts/eval.py']);
    expect(evaluation.artifacts[0]).toEqual({
      id: 'f1',
      kind: 'value',
      path: 'results/eval.json',
      selector: '$.f1',
      format: '.3f',
    });
  });

  describe("the producer's `tests` declaration", () => {
    const parseWithTests = (testsYaml: string) =>
      parseManifestYaml(testsManifest(testsYaml), 'manifest.yaml');

    it('testTestsDeclarationIsParsed', () => {
      const result = parseWithTests(
        [`- {idea: ${ideaId}, version: 2, kb: ${kbId}}`, `- {idea: ${ideaId}, version: 3}`].join(
          '\n',
        ),
      );
      expect(result.problems).toEqual([]);
      expect(only(result.producers).tests).toEqual([
        { kb: kbId, idea: ideaId, version: 2 },
        { idea: ideaId, version: 3 },
      ]);
    });

    it('testProducerWithoutTestsHasNone', () => {
      const result = parseManifestYaml(
        'version: 1\nproducers:\n  - {id: p, script: s.py, artifacts: [{id: a, kind: figure, path: a.png}]}\n',
        'manifest.yaml',
      );
      expect(only(result.producers).tests).toEqual([]);
      expect(result.problems).toHaveLength(0);
    });

    it('testTestsEntriesWithErrorsAreReportedAndSkipped', () => {
      const result = parseWithTests(
        [
          '- {idea: not-an-idea, version: 1}',
          `- {idea: ${ideaId}, version: 0}`,
          `- {idea: ${ideaId}, version: "2"}`,
          `- {idea: ${ideaId}, version: 1.5}`,
          `- {idea: ${ideaId}}`,
          '- {version: 1}',
          `- {idea: ${ideaId}, version: 1, kb: kb-short}`,
          `- {idea: ${ideaId}, version: 1, kb: ${kbId.toUpperCase()}}`,
          '- just-a-string',
          `- {idea: ${ideaId}, version: 4}`,
        ].join('\n'),
      );

      // One bad entry never hides the producer or the good entries.
      expect(only(result.producers).tests).toEqual([{ idea: ideaId, version: 4 }]);
      const messages = result.problems.map((p) => p.message);
      expect(messages).toHaveLength(9);
      expect(messages.some((m) => m.includes('invalid idea id'))).toBe(true);
      expect(messages.filter((m) => m.includes('invalid version'))).toHaveLength(3);
      expect(messages.some((m) => m.includes("missing 'version'"))).toBe(true);
      expect(messages.some((m) => m.includes("missing 'idea'"))).toBe(true);
      expect(messages.filter((m) => m.includes('invalid kb id'))).toHaveLength(2);
      expect(messages.some((m) => m.includes('is not a map'))).toBe(true);
      expect(messages.every((m) => m.includes('calibration'))).toBe(true);
      expect(messages).toContain(
        `'tests' entry 3 of producer 'calibration' has an invalid version: 1.5 (expected a positive integer)`,
      );
      expect(messages).toContain(
        `'tests' entry 2 of producer 'calibration' has an invalid version: 2 (expected a positive integer)`,
      );
    });

    it('testTestsThatIsNotAListIsReported', () => {
      const result = parseManifestYaml(
        'version: 1\nproducers:\n  - {id: p, script: s.py, tests: nope, artifacts: [{id: a, kind: figure, path: a.png}]}\n',
        'manifest.yaml',
      );
      expect(result.problems).toHaveLength(1);
      expect(result.problems[0]!.message).toBe("'tests' in producer 'p' must be a list");
      expect(only(result.producers).id).toBe('p');
    });

    it('testTestsSurviveTheMergeWithRunRecords', async () => {
      const parser = parserFor({
        [manifestPath]: `version: 1\nproducers:\n  - id: train\n    script: scripts/train.py\n    tests: [{idea: ${ideaId}, version: 1}]\n    artifacts:\n      - {id: acc, kind: value, path: results/metrics.json, selector: "$.accuracy"}\n`,
        '.acadus/runs/train-20260621.json': sampleRunRecord,
      });
      const train = only((await parser.parse()).producers);
      expect(train.tests).toEqual([{ idea: ideaId, version: 1 }]);
    });

    it('keeps the first 100 entries and reports the limit (IDX-24)', () => {
      const lines = Array.from({ length: 101 }, (_, i) => `- {idea: ${ideaId}, version: ${i + 1}}`);
      const result = parseWithTests(lines.join('\n'));
      expect(only(result.producers).tests).toHaveLength(100);
      expect(result.problems.map((p) => p.message)).toEqual([
        "Producer 'calibration' declares 101 'tests' entries; at most 100 are used",
      ]);
    });

    it('keeps a duplicate entry once and does not count it', () => {
      const result = parseWithTests(
        [`- {idea: ${ideaId}, version: 2}`, `- {idea: ${ideaId}, version: 2}`].join('\n'),
      );
      expect(only(result.producers).tests).toHaveLength(1);
      expect(result.problems).toEqual([]);
    });

    it('treats a null kb as absent and an empty tests value as no tests', () => {
      const result = parseWithTests(`- {idea: ${ideaId}, version: 2, kb: ~}`);
      expect(result.problems).toEqual([]);
      expect(only(result.producers).tests).toEqual([{ idea: ideaId, version: 2 }]);
      const none = parseManifestYaml(
        'version: 1\nproducers:\n  - {id: p, script: s.py, tests: }\n',
        'm.yaml',
      );
      expect(none.problems).toEqual([]);
    });
  });

  describe('version, producers and entries (PRV-01 to PRV-04)', () => {
    it('reports a YAML error as one problem with the file path and no producers', async () => {
      const parser = parserFor({
        [manifestPath]: 'version: 1\nproducers:\n  - id: train\n    script: [unclosed\n',
      });
      const result = await parser.parseManifestFile();
      expect(result.producers).toEqual([]);
      expect(result.problems).toHaveLength(1);
      expect(result.problems[0]!.message).toMatch(/^Failed to read manifest: /);
      expect(result.problems[0]!.path).toBe(`${ROOT}/${manifestPath}`);
    });

    it('reports a manifest that is not a mapping the same way', async () => {
      for (const text of ['- a\n- b\n', 'just text\n', '42\n']) {
        const result = await parserFor({ [manifestPath]: text }).parseManifestFile();
        expect(result.producers, text).toEqual([]);
        expect(result.problems[0]?.message, text).toMatch(/^Failed to read manifest: /);
      }
    });

    it('treats an empty or comment-only document as no producers and no problems', async () => {
      for (const text of ['', '\n\n', '# only a comment\n', '---\n']) {
        const result = await parserFor({ [manifestPath]: text }).parse();
        expect(result, JSON.stringify(text)).toEqual({ producers: [], problems: [] });
      }
    });

    it('yields no producers and no problem for a document without a producers list', () => {
      expect(parseManifestYaml('version: 1\n', 'm.yaml')).toEqual({ producers: [], problems: [] });
      expect(parseManifestYaml('version: 1\nproducers: nope\n', 'm.yaml').producers).toEqual([]);
    });

    it('reads a UTF-8 manifest with a byte order mark, CRLF line endings and unicode', async () => {
      const text =
        '\uFEFFversion: 1\r\nproducers:\r\n  - id: tränen\r\n    script: scripts/train 1.py\r\n';
      const result = await parserFor({ [manifestPath]: text }).parseManifestFile();
      expect(result.problems).toEqual([]);
      expect(result.producers[0]).toMatchObject({ id: 'tränen', script: 'scripts/train 1.py' });
    });

    it('reports entries that are not maps or have no id and skips them', () => {
      const result = parseManifestYaml(
        'version: 1\nproducers:\n  - just text\n  - {script: s.py}\n  - {id: 12, script: s.py}\n  - {id: ok, script: s.py}\n',
        'm.yaml',
      );
      expect(result.problems.map((p) => p.message)).toEqual([
        'Producer at index 0 is not a map',
        "Producer at index 1 missing 'id'",
        "Producer at index 2 missing 'id'",
      ]);
      expect(result.producers.map((p) => p.id)).toEqual(['ok']);
    });

    it('reports a producer without a script and skips it', () => {
      const result = parseManifestYaml('version: 1\nproducers:\n  - {id: p}\n', 'm.yaml');
      expect(result.problems.map((p) => p.message)).toEqual(["Producer 'p' missing 'script'"]);
      expect(result.producers).toEqual([]);
    });

    it('reads a bare string as the only input or arg and drops non-strings (PRV-02)', () => {
      const result = parseManifestYaml(
        'version: 1\nproducers:\n  - {id: p, script: s.py, inputs: data/a.csv, args: [-x, 3, y, "z"], env: {SEED: 42, FLAG: yes, LR: 0.50, NONE: ~}}\n',
        'm.yaml',
      );
      const p = only(result.producers);
      expect(p.inputs).toEqual(['data/a.csv']);
      expect(p.args).toEqual(['-x', 'y', 'z']);
      expect(p.env).toEqual({ SEED: '42', FLAG: 'true', LR: '0.5', NONE: 'null' });
    });

    it('prints a float with an integral value the way Kotlin does in an env value', () => {
      const result = parseManifestYaml(
        'version: 1\nproducers:\n  - {id: p, script: s.py, env: {A: 2.0, B: [1, 2.5], C: 1_000}}\n',
        'm.yaml',
      );
      expect(only(result.producers).env).toEqual({ A: '2.0', B: '[1, 2.5]', C: '1000' });
    });

    it('reads kind case-insensitively and reports an invalid kind (PRV-03)', () => {
      const result = parseManifestYaml(
        [
          'version: 1',
          'producers:',
          '  - id: p',
          '    script: s.py',
          '    artifacts:',
          '      - {id: a, kind: Figure, path: a.png}',
          '      - {id: b, kind: image, path: b.png}',
          '      - {id: c, kind: VALUE, path: c.json}',
          '      - {kind: figure, path: d.png}',
          '      - {id: e, kind: figure}',
          '      - plain text',
          '      - {id: f, path: f.png}',
          '',
        ].join('\n'),
        'm.yaml',
      );
      expect(only(result.producers).artifacts.map((a) => [a.id, a.kind])).toEqual([
        ['a', 'figure'],
        ['c', 'value'],
      ]);
      expect(result.problems.map((p) => p.message)).toEqual([
        "Artifact 'b' has invalid kind: image",
        "Artifact in producer 'p' missing 'id'",
        "Artifact 'e' missing 'path'",
        "Artifact 'f' has invalid kind: null",
      ]);
    });

    it('accepts an artifact id with any characters, as the parser does not check a pattern', () => {
      const result = parseManifestYaml(
        'version: 1\nproducers:\n  - {id: p, script: s.py, artifacts: [{id: "bad id!", kind: figure, path: a.png}]}\n',
        'm.yaml',
      );
      expect(result.problems).toEqual([]);
    });

    it('expands the kind: values shorthand in map order with an optional prefix (PRV-04)', () => {
      const result = parseManifestYaml(
        [
          'version: 1',
          'producers:',
          '  - id: p',
          '    script: s.py',
          '    artifacts:',
          '      - kind: values',
          '        path: results/m.json',
          '        prefix: m_',
          '        entries:',
          '          zeta: {selector: "$.z"}',
          '          acc: {selector: "$.acc", format: ".2%"}',
          '          10: {selector: "$.ten"}',
          '          bad: just a string',
          '      - kind: values',
          '        entries: {a: {selector: "$.a"}}',
          '      - kind: values',
          '        path: x.json',
          '',
        ].join('\n'),
        'm.yaml',
      );
      expect(only(result.producers).artifacts).toEqual([
        { id: 'm_zeta', kind: 'value', path: 'results/m.json', selector: '$.z' },
        { id: 'm_acc', kind: 'value', path: 'results/m.json', selector: '$.acc', format: '.2%' },
        { id: 'm_10', kind: 'value', path: 'results/m.json', selector: '$.ten' },
      ]);
      expect(result.problems.map((p) => p.message)).toEqual([
        "'values' shorthand in producer 'p' missing 'path'",
        "'values' shorthand in producer 'p' missing 'entries'",
      ]);
    });

    it('reports a values block without a path or an entry without an id (PRV-04)', () => {
      const noPath = parseManifestYaml(
        'version: 1\nproducers:\n  - {id: p, script: s.py, values: {artifacts: [{id: a}]}}\n',
        'm.yaml',
      );
      expect(noPath.problems.map((p) => p.message)).toEqual([
        "'values' block in producer 'p' missing 'path'",
      ]);
      const noId = parseManifestYaml(
        'version: 1\nproducers:\n  - {id: p, script: s.py, values: {path: v.json, artifacts: [{selector: "$.a"}, {id: b}, 7]}}\n',
        'm.yaml',
      );
      expect(noId.problems.map((p) => p.message)).toEqual([
        "Artifact in 'values' block of producer 'p' missing 'id'",
      ]);
      expect(only(noId.producers).artifacts.map((a) => a.id)).toEqual(['b']);
      const none = parseManifestYaml(
        'version: 1\nproducers:\n  - {id: p, script: s.py, values: {path: v.json}}\n',
        'm.yaml',
      );
      expect(none.problems).toEqual([]);
    });

    it('lets a repeated key win and keep the first position, and merges anchors', () => {
      const result = parseManifestYaml(
        [
          'version: 1',
          'producers:',
          '  - &base {id: p, script: first.py, interpreter: python3}',
          '  - <<: *base',
          '    id: q',
          '    script: second.py',
          '  - {id: r, id: s, script: r.py}',
          '',
        ].join('\n'),
        'm.yaml',
      );
      expect(result.problems).toEqual([]);
      expect(result.producers.map((p) => [p.id, p.script, p.interpreter])).toEqual([
        ['p', 'first.py', 'python3'],
        ['q', 'second.py', 'python3'],
        ['s', 'r.py', 'project'],
      ]);
    });

    it('does not turn a bare y or n into a boolean, as SnakeYAML does not', () => {
      const result = parseManifestYaml(
        'version: 1\nproducers:\n  - {id: p, script: s.py, env: {A: y, B: n, C: yes, D: no}}\n',
        'm.yaml',
      );
      expect(only(result.producers).env).toEqual({ A: 'y', B: 'n', C: 'true', D: 'false' });
    });
  });

  describe('run records (PRV-08)', () => {
    it('skips blank files, reports unreadable ones and ignores running and aggregate records', async () => {
      const finished = (id: string, extra: object = {}) =>
        JSON.stringify({
          schema_version: 2,
          run_id: id,
          producer_id: 'p',
          runner: 'built-in',
          state: 'finished',
          state_history: [],
          timestamp: '2026-06-21T10:00:00.000Z',
          script: 's.py',
          artifacts: [{ id: id.replace('-', '_'), kind: 'figure', path: `${id}.png` }],
          ...extra,
        });
      const fs = memoryProject({
        '.acadus/runs/blank.json': '   \n',
        '.acadus/runs/broken.json': '{ not json',
        '.acadus/runs/running.json': JSON.stringify({
          schema_version: 2,
          run_id: 'running',
          producer_id: 'q',
          runner: 'built-in',
          state: 'running',
          state_history: [],
          timestamp: '2026-06-21T10:00:00.000Z',
        }),
        '.acadus/runs/agg.json': finished('agg-1', {
          aggregate_of: 'x',
          producer_id: 'p-aggregate',
        }),
        '.acadus/runs/notes.txt': 'ignored',
        '.acadus/runs/good.json': finished('good-1'),
      });
      const result = await new ArtifactManifestParser(fs, ROOT).parseRunRecords();
      expect(result.producers.map((p) => p.id)).toEqual(['p']);
      expect(result.problems).toHaveLength(1);
      expect(result.problems[0]!.message).toMatch(/^Failed to parse run record: not valid JSON/);
      expect(result.problems[0]!.path).toBe(`${ROOT}/.acadus/runs/broken.json`);
    });

    it('uses the record with the greatest timestamp for each producer', async () => {
      const record = (name: string, timestamp: string) =>
        JSON.stringify({
          producer_id: 'p',
          script: `${name}.py`,
          exit_code: 0,
          timestamp,
          artifacts: [],
        });
      const fs = memoryProject({
        '.acadus/runs/a.json': record('old', '2026-06-21T10:00:00'),
        '.acadus/runs/b.json': record('newest', '2026-06-23T10:00:00'),
        '.acadus/runs/c.json': record('middle', '2026-06-22T10:00:00'),
      });
      const result = await new ArtifactManifestParser(fs, ROOT).parseRunRecords();
      expect(only(result.producers).script).toBe('newest.py');
    });

    it('reads a failed version 1 record as not finished', async () => {
      const fs = memoryProject({
        '.acadus/runs/x.json': JSON.stringify({ producer_id: 'p', exit_code: 1 }),
        '.acadus/runs/y.json': JSON.stringify({ producer_id: 'q', exit_code: 0, timed_out: true }),
        '.acadus/runs/z.json': JSON.stringify({ producer_id: 'r', exit_code: 0, cancelled: true }),
      });
      const result = await new ArtifactManifestParser(fs, ROOT).parseRunRecords();
      expect(result.producers).toEqual([]);
    });

    it('a project whose manifest is empty shows the producer from a finished record', async () => {
      const parser = parserFor({
        [manifestPath]: '',
        '.acadus/runs/x.json': JSON.stringify({
          producer_id: 'p',
          script: 'scripts/p.py',
          exit_code: 0,
          artifacts: [{ id: 'a', kind: 'figure', path: 'a.png' }],
        }),
      });
      const result = await parser.parse();
      expect(result.producers.map((p) => p.id)).toEqual(['p']);
      expect(result.producers[0]!.artifacts).toHaveLength(1);
    });

    it('does not read a run record again while its file is unchanged and old enough', async () => {
      const fs = memoryProject({
        '.acadus/runs/x.json': JSON.stringify({ producer_id: 'p', exit_code: 0 }),
      });
      fs.touch(`${ROOT}/.acadus/runs/x.json`, Date.now() - 60_000);
      const parser = new ArtifactManifestParser(fs, ROOT);
      let reads = 0;
      const readText = fs.readText.bind(fs);
      fs.readText = async (file: string) => {
        if (file.endsWith('x.json')) reads++;
        return readText(file);
      };
      await parser.parseRunRecords();
      await parser.parseRunRecords();
      expect(reads).toBe(1);
      fs.setFile(
        `${ROOT}/.acadus/runs/x.json`,
        JSON.stringify({ producer_id: 'p2', exit_code: 0 }),
      );
      fs.touch(`${ROOT}/.acadus/runs/x.json`, Date.now() - 50_000);
      const again = await parser.parseRunRecords();
      expect(again.producers.map((p) => p.id)).toEqual(['p2']);
    });
  });
});
