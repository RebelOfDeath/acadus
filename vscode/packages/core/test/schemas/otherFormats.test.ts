import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  aggregateSchema,
  agentJobRecordSchema,
  experimentDefinitionSchema,
  experimentStateSchema,
  fingerprintSchema,
  graphFileSchema,
  graphFileStrictSchema,
  graphProducerSchema,
  implementationRecordSchema,
  implementationSummaryFileSchema,
  jobFileSchema,
  latexStateSchema,
  pinnedRunSchema,
  planFrontMatterSchema,
  planSmokeSchema,
  safeParse,
  trackedReferenceSchema,
  zoteroReferencesFileSchema,
} from '../../src/schemas';
import { omit, pluginData, readJson } from './helpers';

function issues(schema: Parameters<typeof safeParse>[0], input: unknown): string[] {
  const outcome = safeParse(schema, input);
  return outcome.ok ? [] : outcome.issues;
}

describe('job file (.acadus/jobs/<run id>.json)', () => {
  it('accepts the handle acadus-exp writes', () => {
    expect(
      issues(jobFileSchema, {
        run_id: 'train-2026-10-31T12-00-00-000',
        producer_id: 'train',
        owner_pid: 4711,
        created_at: '2026-10-31T12:00:00.000Z',
        target: { name: 'cluster', host: { kind: 'ssh', alias: 'x' } },
        run_dir: '/scratch/u/run',
        code_dir: '/scratch/u/code',
        handle: null,
        timeout: 3600,
        started_ms: null,
        cancel_requested_at: null,
        remote_code: false,
        code: null,
        producer_decl: { id: 'train', script: 's.py', inputs: [], args: [], env: {} },
      }),
    ).toEqual([]);
  });

  it('accepts an empty object and keeps unknown keys', () => {
    const outcome = safeParse(jobFileSchema, {
      handle: { pid: 1, scheduler: 'slurm', job: '9' },
      extra: [1],
    });
    expect(outcome.ok && (outcome.value as Record<string, unknown>)['extra']).toEqual([1]);
    expect(issues(jobFileSchema, {})).toEqual([]);
  });

  it('refuses a file that is not an object', () => {
    expect(issues(jobFileSchema, [])[0]).toMatch(/^\(root\): /);
    expect(issues(jobFileSchema, { owner_pid: 'x' })[0]).toMatch(/^owner_pid: /);
  });
});

describe('agent job record', () => {
  const record = {
    schema: 'acadus-agent-job/1',
    id: 'rewrite-20261126T100000-abc123',
    role: 'rewrite',
    kind: 'completion',
    engine: 'claude-cli',
    permissionProfile: 'read-only',
    mcpServers: [],
    status: 'succeeded',
    startedAt: '2026-11-26T10:00:00Z',
    finishedAt: '2026-11-26T10:00:03Z',
    durationMs: 3000,
  };

  it('accepts what the Kotlin writer produces (defaults written, nulls left out)', () => {
    expect(issues(agentJobRecordSchema, record)).toEqual([]);
  });

  it('fills the defaults a hand-written or older file lacks', () => {
    const bare = omit(record, 'schema', 'mcpServers');
    const outcome = safeParse(agentJobRecordSchema, bare);
    expect(outcome.ok && outcome.value.schema).toBe('acadus-agent-job/1');
    expect(outcome.ok && outcome.value.mcpServers).toEqual([]);
  });

  it('accepts a full record with usage, changed files and an error', () => {
    expect(
      issues(agentJobRecordSchema, {
        ...record,
        model: 'claude-sonnet-5',
        promptTemplateId: 'rewrite',
        promptTemplateVersion: 2,
        workspace: '/tmp/ünï code/ws',
        mcpServers: ['acadus', 'acadus-kb'],
        status: 'timed_out',
        inputTokens: 1200,
        outputTokens: 80,
        costUsd: 0.0123,
        turns: 4,
        changedFiles: ['paper/main.tex'],
        transcript: 'session-1',
        error: 'timed out after 60 s',
      }),
    ).toEqual([]);
  });

  it('accepts explicit nulls in the nullable keys', () => {
    expect(
      issues(agentJobRecordSchema, {
        ...record,
        model: null,
        workspace: null,
        changedFiles: null,
        error: null,
      }),
    ).toEqual([]);
  });

  it('refuses a record without an id or with a text duration', () => {
    const noId = omit(record, 'id');
    expect(issues(agentJobRecordSchema, noId)[0]).toMatch(/^id: /);
    expect(issues(agentJobRecordSchema, { ...record, durationMs: '3' })[0]).toMatch(
      /^durationMs: /,
    );
  });

  it('keeps unknown keys', () => {
    const outcome = safeParse(agentJobRecordSchema, { ...record, future: true });
    expect(outcome.ok && (outcome.value as Record<string, unknown>)['future']).toBe(true);
  });
});

describe('implementation summary file', () => {
  it('accepts what the plugin writes', () => {
    expect(
      issues(implementationSummaryFileSchema, {
        summary: 's',
        deviations: ['d'],
        assumptions_changed: [],
        hard: ['h'],
        revised_statement: '',
      }),
    ).toEqual([]);
  });
  it('defaults every key', () => {
    const outcome = safeParse(implementationSummaryFileSchema, {});
    expect(outcome.ok && outcome.value).toEqual({
      summary: '',
      deviations: [],
      assumptions_changed: [],
      hard: [],
      revised_statement: '',
    });
  });
});

describe('experiment state file', () => {
  const state = {
    format: 'acadus-experiment-state/1',
    experiment_id: 'lr-depth',
    producer: 'train',
    description: null,
    target: 'gpu-box',
    tests: [{ idea: 'idea-x-abcdef', version: 2 }],
    commit: '0123456789abcdef0123456789abcdef01234567',
    dirty: false,
    patch_hash: null,
    concurrency: 1,
    budget: { max_runs: 30, max_hours: 12.0 },
    seeds: [0, 1],
    invocation: {
      pid: 48211,
      started_at: '2026-10-31T12:00:00.000Z',
      ended_at: null,
      state: 'running',
      stopped: null,
      rerun: false,
      started_runs: 7,
      deadline: null,
    },
    items: [
      {
        index: 0,
        configuration: 'depth=2,lr=0.1',
        config_id: 'depth_2_lr_0_1',
        params: { depth: 2, lr: 0.1 },
        seed: 0,
        run_id: null,
        state: 'pending',
        reused: false,
        values: {},
      },
      {
        index: 1,
        configuration: 'depth=2,lr=0.1',
        config_id: 'depth_2_lr_0_1',
        params: { depth: 2, lr: 0.1 },
        seed: 1,
        run_id: 'train-2026-10-31T12-00-01-123',
        state: 'finished',
        reused: true,
        values: { acc: 0.81 },
        job_id: '99',
        scheduler_state: 'COMPLETED',
      },
    ],
  };

  it('accepts a state file as acadus-exp writes it', () => {
    expect(issues(experimentStateSchema, state)).toEqual([]);
  });

  it('is tolerant like Kotlin, which reads a few keys: no invocation, no items, an empty object', () => {
    expect(issues(experimentStateSchema, {})).toEqual([]);
    expect(issues(experimentStateSchema, { items: [] })).toEqual([]);
    expect(
      issues(experimentStateSchema, {
        invocation: { state: 'running' },
        items: [{ state: 'queued' }],
      }),
    ).toEqual([]);
  });

  it('keeps unknown keys', () => {
    const outcome = safeParse(experimentStateSchema, {
      ...state,
      later: 1,
      items: [{ state: 'queued', extra: 'x' }],
    });
    expect(outcome.ok && (outcome.value as Record<string, unknown>)['later']).toBe(1);
  });

  it('refuses an item without a state and an item state that is not text', () => {
    expect(issues(experimentStateSchema, { items: [{ index: 0 }] })[0]).toMatch(
      /^items\[0\]\.state: /,
    );
    expect(issues(experimentStateSchema, { items: [{ state: 3 }] })[0]).toMatch(
      /^items\[0\]\.state: /,
    );
  });

  it('refuses a values map with a non-number', () => {
    expect(
      issues(experimentStateSchema, { items: [{ state: 'finished', values: { acc: 'high' } }] })[0],
    ).toMatch(/^items\[0\]\.values\.acc: /);
  });
});

describe('aggregate.json and the pinned run file', () => {
  const metric = { n: 5, mean: 0.81, std: 0.02, min: 0.78, max: 0.84, run_ids: ['train-1'] };
  const aggregate = {
    format: 'acadus-aggregate/1',
    experiment_id: 'lr-depth',
    producer: 'train',
    commit: '0123',
    target: 'gpu-box',
    tests: [],
    seeds: [0, 1, 2, 3, 4],
    metrics: ['acc'],
    configurations: [
      {
        id: 'depth_2_lr_0_1',
        key: 'depth=2,lr=0.1',
        params: { depth: 2, lr: 0.1 },
        runs: { planned: 5, pending: 0, running: 0, finished: 5, failed: 0, cancelled: 0, lost: 0 },
        run_ids: ['train-1'],
        metrics: { acc: metric },
      },
    ],
    by_id: { depth_2_lr_0_1: { acc: metric } },
  };

  it('accepts the aggregate of the experiments documentation', () => {
    expect(issues(aggregateSchema, aggregate)).toEqual([]);
  });

  it('accepts a single run, where std is null', () => {
    expect(
      issues(aggregateSchema, {
        ...aggregate,
        by_id: { c: { acc: { ...metric, n: 1, std: null } } },
      }),
    ).toEqual([]);
  });

  it('refuses another format string', () => {
    expect(issues(aggregateSchema, { ...aggregate, format: 'acadus-aggregate/2' })[0]).toMatch(
      /^format: /,
    );
  });

  it('accepts a pinned run as the plugin writes it', () => {
    expect(
      issues(pinnedRunSchema, {
        format: 'acadus-promoted-run/1',
        experiment_id: 'e',
        run_id: 'r',
        configuration: '',
        config_id: '',
        seed: 3,
        params: { lr: 0.1 },
        commit: 'abc',
        ended_at: '2026-10-31T12:00:00Z',
        values: { acc: 0.8 },
      }),
    ).toEqual([]);
    expect(
      issues(pinnedRunSchema, {
        format: 'acadus-promoted-run/1',
        experiment_id: 'e',
        run_id: 'r',
        values: {},
      }),
    ).toEqual([]);
  });

  it('refuses a pinned run without values', () => {
    expect(
      issues(pinnedRunSchema, {
        format: 'acadus-promoted-run/1',
        experiment_id: 'e',
        run_id: 'r',
      })[0],
    ).toMatch(/^values: /);
  });
});

describe('experiment definition (.acadus/experiments/<id>.yaml)', () => {
  it('accepts the shapes of the experiments documentation', () => {
    const doc: unknown = parse(`
id: lr-depth
description: sweep
producer: train
tests:
  - idea: idea-trust-calibration-probe-k3x5q2
    version: 2
params:
  grid:
    lr: [0.1, 0.01]
    depth: [2, 4]
seeds: {count: 5, start: 0}
target: gpu-box
concurrency: 2
budget: {max_runs: 30, max_hours: 12}
`);
    expect(issues(experimentDefinitionSchema, doc)).toEqual([]);
  });

  it('accepts one test as a map, seeds as a list, and a list of parameter sets', () => {
    expect(
      issues(experimentDefinitionSchema, {
        id: 'e1',
        producer: 'p',
        tests: { idea: 'idea-x-abcdef', version: 1 },
        params: { list: [{ lr: 1 }, { lr: 2 }] },
        seeds: [0, 1, 2],
        budget: { max_runs: 3 },
      }),
    ).toEqual([]);
  });

  it('needs id, producer and budget.max_runs', () => {
    expect(
      issues(experimentDefinitionSchema, { producer: 'p', budget: { max_runs: 1 } })[0],
    ).toMatch(/^id: /);
    expect(issues(experimentDefinitionSchema, { id: 'e', budget: { max_runs: 1 } })[0]).toMatch(
      /^producer: /,
    );
    expect(issues(experimentDefinitionSchema, { id: 'e', producer: 'p', budget: {} })[0]).toMatch(
      /^budget\.max_runs: /,
    );
  });
});

describe('plan front matter and smoke block', () => {
  const front = {
    id: 'plan-probe-m4n8r1',
    idea: 'idea-trust-calibration-probe-k3x5q2@2',
    status: 'draft',
    created_at: '2026-11-26T10:00:00Z',
    approved_at: null,
    approved_by: null,
  };

  it('accepts a front matter object', () => {
    expect(issues(planFrontMatterSchema, front)).toEqual([]);
  });

  it('accepts what yaml parses: timestamps as text, and Dates from a YAML 1.1 reader', () => {
    expect(
      issues(
        planFrontMatterSchema,
        parse(
          'id: plan-x-abc123\nidea: idea-x-abcdef@1\nstatus: approved\ncreated_at: 2026-11-26T10:00:00Z\nkb: kb-01jb3k9x4q8m2r7t5v6w0y1z2a\n',
        ),
      ),
    ).toEqual([]);
    expect(
      issues(planFrontMatterSchema, {
        ...front,
        created_at: new Date('2026-11-26T10:00:00Z'),
        approved_at: new Date(),
        approved_by: 'Ünï Ö',
      }),
    ).toEqual([]);
  });

  it.each([
    [{ id: 'plan-x-12345' }, 'id'],
    [{ id: 'Plan-x-abc123' }, 'id'],
    [{ idea: 'idea-x-abcdef' }, 'idea'],
    [{ idea: 'idea-x-abcdef@0' }, 'idea'],
    [{ idea: 'idea-x-abcdef@1.5' }, 'idea'],
    [{ status: 'done' }, 'status'],
  ])('refuses %j at %s', (patch, key) => {
    expect(issues(planFrontMatterSchema, { ...front, ...patch })[0]).toMatch(
      new RegExp(`^${key}: `),
    );
  });

  it('keeps unknown keys', () => {
    const outcome = safeParse(planFrontMatterSchema, { ...front, owner: 'me' });
    expect(outcome.ok && (outcome.value as Record<string, unknown>)['owner']).toBe('me');
  });

  it('smoke needs a non-blank producer; target and params are optional', () => {
    expect(
      issues(planSmokeSchema, {
        producer: 'train',
        target: 'local',
        params: { epochs: 1, name: 'x' },
      }),
    ).toEqual([]);
    expect(issues(planSmokeSchema, { producer: 'train' })).toEqual([]);
    expect(issues(planSmokeSchema, { producer: '  ' })[0]).toMatch(/^producer: /);
    expect(issues(planSmokeSchema, {})[0]).toMatch(/^producer: /);
  });
});

describe('implementation record', () => {
  const record = {
    format: 'acadus-implementation/1',
    id: 'impl-probe-k3x9q2',
    plan: 'plan-probe-m4n8r1',
    idea: { idea: 'idea-trust-calibration-probe-k3x5q2', version: 2, kb: null },
    agent: { job_id: 'implement-20261126T100000-abc123', engine: 'claude-cli', model: null },
    branch: 'acadus/impl-probe-k3x9q2',
    base_commit: '0123456789abcdef0123456789abcdef01234567',
    head_commit: null,
    producers: ['train'],
    checks: [{ check: 'manifest-valid', status: 'passed', message: null }],
    suggestions: [],
    state: 'running',
    created_at: '2026-11-26T10:00:00Z',
    ended_at: null,
  };

  it('accepts a running record as the plugin writes it (every key, nulls included)', () => {
    expect(issues(implementationRecordSchema, record)).toEqual([]);
  });

  it('accepts a done record with a head commit and the three check ids', () => {
    expect(
      issues(implementationRecordSchema, {
        ...record,
        state: 'done',
        head_commit: '89abcdef0123456789abcdef0123456789abcdef',
        ended_at: '2026-11-26T11:00:00Z',
        checks: [
          { check: 'manifest-valid', status: 'passed', message: null },
          { check: 'producer-declares-tests', status: 'failed', message: 'none declares tests' },
          { check: 'smoke-run', status: 'skipped', message: 'not started' },
        ],
      }),
    ).toEqual([]);
  });

  it('defaults format, suggestions and a missing kb', () => {
    const bare = omit(record, 'format', 'suggestions');
    const outcome = safeParse(implementationRecordSchema, {
      ...bare,
      idea: { idea: 'idea-x-abcdef', version: 1 },
    });
    expect(outcome.ok && outcome.value.format).toBe('acadus-implementation/1');
    expect(outcome.ok && outcome.value.suggestions).toEqual([]);
  });

  it('needs head_commit and ended_at as keys (null while running)', () => {
    const noHead = omit(record, 'head_commit');
    expect(issues(implementationRecordSchema, noHead)[0]).toMatch(/^head_commit: /);
    const noEnd = omit(record, 'ended_at');
    expect(issues(implementationRecordSchema, noEnd)[0]).toMatch(/^ended_at: /);
  });

  it.each([
    [{ id: 'impl-probe-K3X9Q2' }, 'id'],
    [{ base_commit: 'abc' }, 'base_commit'],
    [{ state: 'paused' }, 'state'],
    [{ format: 'acadus-implementation/2' }, 'format'],
    [{ branch: '' }, 'branch'],
    [{ idea: { idea: 'idea-x-abcdef', version: 0 } }, 'idea.version'],
    [{ checks: [{ check: 'c', status: 'ok' }] }, 'checks\\[0\\]\\.status'],
  ])('refuses %j at %s', (patch, path) => {
    expect(issues(implementationRecordSchema, { ...record, ...patch })[0]).toMatch(
      new RegExp(`^${path}: `),
    );
  });

  it('keeps unknown keys', () => {
    const outcome = safeParse(implementationRecordSchema, { ...record, future: 1 });
    expect(outcome.ok && (outcome.value as Record<string, unknown>)['future']).toBe(1);
  });

  it('the copy of the JSON Schema names the same required keys', () => {
    const schema = readJson(pluginData('implementation', 'implementation-1.schema.json')) as {
      required: string[];
    };
    const outcome = safeParse(implementationRecordSchema, {});
    const missing = !outcome.ok ? outcome.issues.map((line) => line.split(':')[0]) : [];
    for (const key of schema.required.filter((k) => k !== 'format')) {
      expect(missing, key).toContain(key);
    }
  });
});

describe('zotero-references.json', () => {
  const ref = {
    zoteroKey: 'ABCD1234',
    citeKey: 'smith2024',
    lastSyncedEntryText: '@article{smith2024,\r\n  title={Ünï}\r\n}',
  };

  it('accepts an empty array and a reference with defaults', () => {
    expect(issues(zoteroReferencesFileSchema, [])).toEqual([]);
    const outcome = safeParse(zoteroReferencesFileSchema, [ref]);
    expect(outcome.ok && outcome.value[0]).toMatchObject({
      libraryId: '0',
      libraryIsGroup: false,
      libraryName: 'My Library',
    });
  });

  it('keeps CRLF in the entry text byte for byte', () => {
    const outcome = safeParse(trackedReferenceSchema, ref);
    expect(outcome.ok && outcome.value.lastSyncedEntryText).toBe(ref.lastSyncedEntryText);
  });

  it('accepts extra fields and keeps them (REF-11)', () => {
    const outcome = safeParse(zoteroReferencesFileSchema, [
      { ...ref, addedBy: 'someone', libraryId: '77', libraryIsGroup: true, libraryName: 'Lab' },
    ]);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect((outcome.value[0] as Record<string, unknown>)['addedBy']).toBe('someone');
      expect(outcome.value[0]?.libraryId).toBe('77');
    }
  });

  it('refuses a file that is not an array and a reference without a cite key', () => {
    expect(issues(zoteroReferencesFileSchema, { refs: [] })[0]).toMatch(/^\(root\): /);
    expect(
      issues(zoteroReferencesFileSchema, [{ zoteroKey: 'A', lastSyncedEntryText: 'x' }])[0],
    ).toMatch(/^\[0\]\.citeKey: /);
  });
});

describe('graph.json', () => {
  const fingerprint = {
    producerId: 'train',
    inputsHash: 'sha256:' + '1'.repeat(64),
    outputsHash: { fig: 'sha256:' + '2'.repeat(64) },
    producedAtCommit: null,
    producedAtIso: null,
  };

  it('a fingerprint without the default-valued keys gets producedDirty false and fingerprintVersion 1', () => {
    const outcome = safeParse(fingerprintSchema, fingerprint);
    expect(outcome.ok && outcome.value).toMatchObject({
      producedDirty: false,
      fingerprintVersion: 1,
    });
  });

  it('keeps written non-default values', () => {
    const outcome = safeParse(fingerprintSchema, {
      ...fingerprint,
      producedAtCommit: 'abc',
      producedAtIso: '2026-11-26T10:00:00Z',
      producedDirty: true,
      fingerprintVersion: 2,
    });
    expect(outcome.ok && outcome.value).toMatchObject({
      producedDirty: true,
      fingerprintVersion: 2,
      producedAtCommit: 'abc',
    });
  });

  it('refuses a fingerprint that lacks a nullable key entirely, as Kotlin does', () => {
    const rest = omit(fingerprint, 'producedAtCommit');
    expect(issues(fingerprintSchema, rest)[0]).toMatch(/^producedAtCommit: /);
    const rest2 = omit(fingerprint, 'producedAtIso');
    expect(issues(fingerprintSchema, rest2)[0]).toMatch(/^producedAtIso: /);
  });

  it('a producer without default-valued keys gets the defaults', () => {
    const outcome = safeParse(graphProducerSchema, {
      id: 'p',
      script: 's.py',
      artifacts: [{ id: 'a', kind: 'figure', path: 'f.png' }],
    });
    expect(outcome.ok && outcome.value).toMatchObject({
      interpreter: 'project',
      inputs: [],
      args: [],
      env: {},
      tests: [],
    });
  });

  it('accepts a whole file, and the lenient form lets a bad entry through for per-entry decoding', () => {
    const file = {
      producers: [
        {
          id: 'p',
          script: 's.py',
          artifacts: [{ id: 'a', kind: 'value', path: 'm.json', selector: '$.a', format: '.2f' }],
        },
      ],
      bindings: [
        {
          artifactId: 'a',
          manuscriptPath: 'paper/main.tex',
          startOffset: 10,
          endOffset: 30,
          kind: 'value',
          renderedText: '0.93',
        },
      ],
      fingerprints: { p: fingerprint },
    };
    expect(issues(graphFileStrictSchema, file)).toEqual([]);
    const withBad = { ...file, fingerprints: { p: fingerprint, q: { producerId: 'q' } } };
    expect(issues(graphFileStrictSchema, withBad)[0]).toMatch(/^fingerprints\.q\./);
    expect(issues(graphFileSchema, withBad)).toEqual([]);
  });

  it('only needs fingerprints (producers and bindings are recomputed)', () => {
    expect(issues(graphFileSchema, { fingerprints: {} })).toEqual([]);
    expect(issues(graphFileSchema, { producers: [] })[0]).toMatch(/^fingerprints: /);
  });

  it('refuses text that is not an object', () => {
    expect(issues(graphFileSchema, [])[0]).toMatch(/^\(root\): /);
  });
});

describe('latex-state.json', () => {
  it('accepts the three keys and keeps others', () => {
    const outcome = safeParse(latexStateSchema, {
      compile_inputs_hash: 'abc',
      compiled_at_iso: '2026-11-26T10:00:00Z',
      pdf_path: 'paper/ünï main.pdf',
      more: 1,
    });
    expect(outcome.ok).toBe(true);
    expect(issues(latexStateSchema, { compile_inputs_hash: 'abc' })[0]).toMatch(
      /^compiled_at_iso: /,
    );
  });
});

describe('manifest file read by yaml, CRLF line endings', () => {
  it('reads a CRLF manifest the same as an LF one', () => {
    const text = readFileSync(pluginData('manifest', 'basic', '.acadus', 'manifest.yaml'), 'utf8');
    expect(parse(text.replace(/\n/g, '\r\n'))).toEqual(parse(text));
  });
});
