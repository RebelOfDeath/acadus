import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  IDEA_ID,
  KB_ID,
  MAX_TESTS,
  manifestArtifactEntrySchema,
  manifestProducerV1Schema,
  manifestProducerV2Schema,
  manifestRunBlockSchema,
  manifestSchema,
  manifestTestEntrySchema,
  safeParse,
} from '../../src/schemas';
import { pluginData } from './helpers';

const IDEA = 'idea-trust-calibration-probe-k3x5q2';
const KB = 'kb-01jb3k9x4q8m2r7t5v6w0y1z2a';

function yamlFile(...segments: string[]): unknown {
  return parse(readFileSync(pluginData(...segments), 'utf8'));
}

function issues(input: unknown): string[] {
  const outcome = safeParse(manifestSchema, input);
  return outcome.ok ? [] : outcome.issues;
}

describe('manifest schema on the plugin fixtures', () => {
  it.each([
    ['manifest/basic/.acadus/manifest.yaml'],
    ['manifest/duplicates/.acadus/manifest.yaml'],
    ['manifest/duplicate-artifacts/.acadus/manifest.yaml'],
    ['manifest/with-runs/.acadus/manifest.yaml'],
    ['acceptance/.acadus/manifest.yaml'],
  ])('accepts %s', (file) => {
    expect(issues(yamlFile(...file.split('/')))).toEqual([]);
  });

  it('keeps the parsed content', () => {
    const outcome = safeParse(
      manifestSchema,
      yamlFile('manifest', 'basic', '.acadus', 'manifest.yaml'),
    );
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.value.producers?.[0]?.id).toBe('train');
  });

  it('accepts the tiny fixture project of the extension tests', () => {
    expect(
      issues(
        parse(
          readFileSync(
            new URL(
              '../../../test-fixtures/fixtures/tiny-project/.acadus/manifest.yaml',
              import.meta.url,
            ),
            'utf8',
          ),
        ),
      ),
    ).toEqual([]);
  });
});

describe('manifest version 1', () => {
  const base = {
    version: 1,
    producers: [
      { id: 'p', script: 's.py', artifacts: [{ id: 'a', kind: 'figure', path: 'f.png' }] },
    ],
  };

  it('accepts a minimal producer', () => {
    expect(issues(base)).toEqual([]);
  });

  it('accepts no producers at all, and an empty list', () => {
    expect(issues({ version: 1 })).toEqual([]);
    expect(issues({ version: 1, producers: [] })).toEqual([]);
  });

  it('refuses the keys of version 2', () => {
    const found = issues({ version: 1, producers: [{ id: 'p', script: 's.py', target: 'gpu' }] });
    expect(found).toEqual(["producers[0].target: 'target' needs manifest version 2"]);
  });

  it('needs a script', () => {
    expect(issues({ version: 1, producers: [{ id: 'p' }] })[0]).toMatch(
      /^producers\[0\]\.script: /,
    );
  });

  it('needs an id', () => {
    expect(issues({ version: 1, producers: [{ script: 's.py' }] })[0]).toMatch(
      /^producers\[0\]\.id: /,
    );
  });

  it('accepts inputs and args as one string or as a list, and null', () => {
    expect(
      issues({
        version: 1,
        producers: [{ id: 'p', script: 's.py', inputs: 'data.csv', args: ['--x'] }],
      }),
    ).toEqual([]);
    expect(issues({ version: 1, producers: [{ id: 'p', script: 's.py', inputs: null }] })).toEqual(
      [],
    );
  });

  it('accepts env values of any type, which Kotlin turns into text', () => {
    expect(
      issues({
        version: 1,
        producers: [{ id: 'p', script: 's.py', env: { A: 1, B: true, C: 'x' } }],
      }),
    ).toEqual([]);
  });

  it('keeps unknown keys on a producer and on the document', () => {
    const outcome = safeParse(manifestSchema, {
      version: 1,
      extra: 1,
      producers: [{ id: 'p', script: 's.py', custom: { a: 1 } }],
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect((outcome.value as Record<string, unknown>)['extra']).toBe(1);
      expect((outcome.value.producers?.[0] as Record<string, unknown>)['custom']).toEqual({ a: 1 });
    }
  });

  it('accepts unicode ids and Windows-style paths without normalising them', () => {
    const doc = {
      version: 1,
      producers: [
        {
          id: 'trän-é',
          script: 'scripts\\trän.py',
          inputs: ['data\\raw données.csv'],
          artifacts: [{ id: 'fig_é', kind: 'figure', path: 'out\\f g.png' }],
        },
      ],
    };
    const outcome = safeParse(manifestSchema, doc);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.value.producers?.[0]?.script).toBe('scripts\\trän.py');
  });
});

describe('manifest versions and documents', () => {
  it('refuses an unsupported version, a missing version and a non-object', () => {
    expect(issues({ version: 3, producers: [] })[0]).toMatch(/^version: /);
    expect(issues({ producers: [] })[0]).toMatch(/^version: /);
    expect(issues({ version: '1', producers: [] })[0]).toMatch(/^version: /);
    expect(issues([])[0]).toMatch(/^\(root\): /);
    expect(issues(null)[0]).toMatch(/^\(root\): /);
    expect(issues('version: 2')[0]).toMatch(/^\(root\): /);
  });

  it('reports a producers value that is not a list', () => {
    expect(issues({ version: 2, producers: { id: 'p' } })[0]).toMatch(/^producers: /);
  });
});

describe('manifest version 2', () => {
  it('accepts a python run block, a command run block, params, target and params_style', () => {
    expect(
      issues({
        version: 2,
        project: 'my-paper',
        producers: [
          {
            id: 'train',
            run: {
              kind: 'python',
              script: 'scripts/train.py',
              interpreter: '.venv/bin/python',
              args: ['--fast'],
            },
            params: { lr: { default: 0.1, type: 'float' }, depth: 3 },
            params_style: 'both',
            target: 'gpu-box',
            tests: [{ idea: IDEA, version: 2, kb: KB }],
            artifacts: [
              { id: 'acc', kind: 'value', path: 'res.json', selector: '$.acc', format: '.1%' },
            ],
          },
          {
            id: 'agg',
            run: { kind: 'command', argv: ['acadus-exp', 'experiment', 'aggregate', 'lr'] },
            artifacts: [],
          },
          { id: 'sh', run: { kind: 'command', shell: 'make' } },
        ],
      }),
    ).toEqual([]);
  });

  it('needs script or run', () => {
    expect(issues({ version: 2, producers: [{ id: 'p' }] })).toEqual([
      "producers[0].script: missing 'script' or 'run'",
    ]);
  });

  it('reports both script and run as Kotlin does', () => {
    const found = issues({
      version: 2,
      producers: [{ id: 'p', script: 'a.py', run: { kind: 'python', script: 'b.py' } }],
    });
    expect(found).toEqual(["producers[0].script: has both 'script' and 'run'; 'run' is used"]);
  });

  it('a python run block needs a script', () => {
    const outcome = safeParse(manifestRunBlockSchema, { kind: 'python' });
    expect(outcome.ok).toBe(false);
  });

  it('accepts the interpreted run kinds and wants a script in them', () => {
    for (const kind of ['r', 'julia', 'matlab', 'octave', 'stata']) {
      expect(safeParse(manifestRunBlockSchema, { kind, script: 'a.x', args: ['-v'] }).ok).toBe(
        true,
      );
      expect(safeParse(manifestRunBlockSchema, { kind }).ok).toBe(false);
    }
  });

  it('refuses an unknown params_style and a blank target', () => {
    expect(
      issues({ version: 2, producers: [{ id: 'p', script: 'a.py', params_style: 'argv' }] })[0],
    ).toMatch(/^producers\[0\]\.params_style: /);
    expect(
      issues({ version: 2, producers: [{ id: 'p', script: 'a.py', target: '  ' }] })[0],
    ).toMatch(/^producers\[0\]\.target: /);
  });

  it('accepts a producer-level values block and the kind: values shorthand', () => {
    expect(
      issues({
        version: 2,
        producers: [
          {
            id: 'p',
            script: 'a.py',
            values: {
              path: 'm.json',
              artifacts: [{ id: 'f1', selector: 'json:.f1', format: '%.3f' }],
            },
            artifacts: [
              {
                kind: 'values',
                path: 'metrics.json',
                prefix: 'm_',
                entries: {
                  acc: { selector: '$.accuracy', format: '.2%' },
                  f1: { selector: '$.f1' },
                  skipped: null,
                },
              },
              { id: 'fig', kind: 'Figure', path: 'f.png' },
            ],
          },
        ],
      }),
    ).toEqual([]);
  });

  it('reports an unknown artifact kind at the entry', () => {
    const found = issues({
      version: 2,
      producers: [{ id: 'p', script: 'a.py', artifacts: [{ id: 'a', kind: 'table', path: 'x' }] }],
    });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^producers\[0\]\.artifacts\[0\]\.kind: /);
  });

  it('reports a missing artifact path and id', () => {
    expect(
      issues({
        version: 2,
        producers: [{ id: 'p', script: 'a.py', artifacts: [{ id: 'a', kind: 'figure' }] }],
      })[0],
    ).toMatch(/^producers\[0\]\.artifacts\[0\]\.path: /);
    expect(
      issues({
        version: 2,
        producers: [{ id: 'p', script: 'a.py', artifacts: [{ kind: 'figure', path: 'p' }] }],
      })[0],
    ).toMatch(/^producers\[0\]\.artifacts\[0\]\.id: /);
  });

  it('parses 10000 artifacts quickly', () => {
    const artifacts = Array.from({ length: 10_000 }, (_, i) => ({
      id: `a${i}`,
      kind: 'value',
      path: 'm.json',
      selector: `$.k${i}`,
    }));
    const started = performance.now();
    const outcome = safeParse(manifestSchema, {
      version: 2,
      producers: [{ id: 'p', script: 's.py', artifacts }],
    });
    expect(outcome.ok).toBe(true);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('entry schemas, for a parser that reports each problem and carries on', () => {
  it('validate one producer entry of each version', () => {
    expect(safeParse(manifestProducerV1Schema, { id: 'p', script: 's.py' }).ok).toBe(true);
    expect(safeParse(manifestProducerV1Schema, { id: 'p' }).ok).toBe(false);
    expect(
      safeParse(manifestProducerV2Schema, { id: 'p', run: { kind: 'command', argv: ['x'] } }).ok,
    ).toBe(true);
    expect(safeParse(manifestArtifactEntrySchema, { id: 'a', kind: 'value', path: 'p' }).ok).toBe(
      true,
    );
  });

  describe('tests entries', () => {
    it('accept an idea with a version, with or without a kb id, and a null kb', () => {
      expect(safeParse(manifestTestEntrySchema, { idea: IDEA, version: 1 }).ok).toBe(true);
      expect(safeParse(manifestTestEntrySchema, { idea: IDEA, version: 1, kb: KB }).ok).toBe(true);
      expect(safeParse(manifestTestEntrySchema, { idea: IDEA, version: 1, kb: null }).ok).toBe(
        true,
      );
    });
    it.each([
      [{ version: 1 }, 'idea'],
      [{ idea: 'idea-Upper-abcdef', version: 1 }, 'idea'],
      [{ idea: 'idea-x-abc1de', version: 1 }, 'idea'],
      [{ idea: IDEA }, 'version'],
      [{ idea: IDEA, version: 0 }, 'version'],
      [{ idea: IDEA, version: 1.5 }, 'version'],
      [{ idea: IDEA, version: '2' }, 'version'],
      [{ idea: IDEA, version: 1, kb: 'kb-short' }, 'kb'],
    ])('refuse %j at %s', (entry, field) => {
      const outcome = safeParse(manifestTestEntrySchema, entry);
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) expect(outcome.issues[0]).toMatch(new RegExp(`^${field}: `));
    });
    it('export the id patterns and the limit', () => {
      expect(IDEA_ID.test(IDEA)).toBe(true);
      expect(KB_ID.test(KB)).toBe(true);
      expect(MAX_TESTS).toBe(100);
    });
  });
});
