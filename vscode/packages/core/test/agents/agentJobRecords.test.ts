import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentJobRecordSchema } from '../../src';
import {
  formatAgentJobRecord,
  javaInstant,
  kotlinDouble,
  redactSecrets,
  writeAgentJobRecord,
} from '../../src/agents';
import { NodeFileSystem } from '../../src/node';
import type { AgentJobRecord } from '../../src/model/agents';

const base: AgentJobRecord = {
  schema: 'acadus-agent-job/1',
  id: 'rewrite-20261126T101112-abc123',
  role: 'rewrite',
  kind: 'completion',
  engine: 'claude-cli',
  permissionProfile: 'read-only',
  mcpServers: [],
  status: 'succeeded',
  startedAt: '2026-11-26T10:11:12Z',
  finishedAt: '2026-11-26T10:11:13.250Z',
  durationMs: 1250,
};

describe('record format (AGT-06, DSK-13)', () => {
  it('writes the keys in declaration order with four-space indent, defaults included, nulls left out', () => {
    expect(formatAgentJobRecord(base)).toBe(`{
    "schema": "acadus-agent-job/1",
    "id": "rewrite-20261126T101112-abc123",
    "role": "rewrite",
    "kind": "completion",
    "engine": "claude-cli",
    "permissionProfile": "read-only",
    "mcpServers": [],
    "status": "succeeded",
    "startedAt": "2026-11-26T10:11:12Z",
    "finishedAt": "2026-11-26T10:11:13.250Z",
    "durationMs": 1250
}
`);
  });

  it('writes nullable fields in declaration order when set, and arrays one item per line', () => {
    const text = formatAgentJobRecord({
      ...base,
      model: 'm',
      promptTemplateId: 'rewrite.system',
      promptTemplateVersion: 1,
      workspace: '/tmp/ws',
      mcpServers: ['kb', 'exp'],
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 300,
      cacheCreationTokens: 40,
      costUsd: 0.5,
      turns: 2,
      changedFiles: ['a.py'],
      transcript: 't',
      error: 'e',
      // a key the type does not know is not written
      ...({ extra: 1 } as object),
    });
    expect(text).toContain('    "mcpServers": [\n        "kb",\n        "exp"\n    ],');
    const keys = [...text.matchAll(/^ {4}"(\w+)":/gm)].map((m) => m[1]);
    expect(keys).toEqual([
      'schema',
      'id',
      'role',
      'kind',
      'engine',
      'model',
      'promptTemplateId',
      'promptTemplateVersion',
      'permissionProfile',
      'workspace',
      'mcpServers',
      'status',
      'startedAt',
      'finishedAt',
      'durationMs',
      'inputTokens',
      'outputTokens',
      'cacheReadTokens',
      'cacheCreationTokens',
      'costUsd',
      'turns',
      'changedFiles',
      'transcript',
      'error',
    ]);
    expect(text).not.toContain('extra');
  });

  it('the output reads back through the record schema', () => {
    const parsed = agentJobRecordSchema.parse(
      JSON.parse(formatAgentJobRecord({ ...base, costUsd: 1 })),
    );
    expect(parsed.id).toBe(base.id);
    expect(parsed.costUsd).toBe(1);
  });

  it('keeps unicode and escapes control characters in error text', () => {
    const text = formatAgentJobRecord({ ...base, error: 'ü 项目 "quoted"\nline\u0001' });
    expect((JSON.parse(text) as AgentJobRecord).error).toBe('ü 项目 "quoted"\nline\u0001');
    expect(text).toContain('ü 项目');
  });

  describe('number and time formats of the Kotlin encoder', () => {
    it.each([
      [0.5, '0.5'],
      [2, '2.0'],
      [0, '0.0'],
      [0.0123, '0.0123'],
      [0.001, '0.001'],
      [0.0005, '5.0E-4'],
      [0.00012345, '1.2345E-4'],
      [1234567.5, '1234567.5'],
      [12345678, '1.2345678E7'],
      [1e7, '1.0E7'],
      [1e21, '1.0E21'],
      [-0.25, '-0.25'],
      [-3, '-3.0'],
    ])('Double.toString(%s) is %s', (value, expected) => {
      expect(kotlinDouble(value)).toBe(expected);
    });

    it('writes costUsd the way Kotlin prints it', () => {
      expect(formatAgentJobRecord({ ...base, costUsd: 2 })).toContain('"costUsd": 2.0');
      expect(formatAgentJobRecord({ ...base, costUsd: 0.0004 })).toContain('"costUsd": 4.0E-4');
    });

    it('prints instants like java.time.Instant', () => {
      expect(javaInstant(Date.UTC(2026, 10, 26, 10, 11, 12))).toBe('2026-11-26T10:11:12Z');
      expect(javaInstant(Date.UTC(2026, 10, 26, 10, 11, 12, 250))).toBe('2026-11-26T10:11:12.250Z');
    });
  });
});

describe('redactSecrets', () => {
  it('testRedactIgnoresBlankSecrets', () => {
    expect(redactSecrets('a key', ['', 'key'])).toBe('a ***');
    expect(redactSecrets(null, ['x'])).toBeNull();
    expect(redactSecrets(undefined, ['x'])).toBeNull();
  });

  it('replaces every occurrence and several secrets, and treats regex characters literally', () => {
    expect(redactSecrets('k1 k1 a.b+c', ['k1', 'a.b+c'])).toBe('*** *** ***');
    expect(redactSecrets('aXb', ['a.b'])).toBe('aXb');
  });
});

describe('writing records on disk', () => {
  it('writes the file atomically, leaves no temporary file, and replaces an older record', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'acadus-records-'));
    try {
      const target = path.join(dir, 'sub folder ü', 'agent-jobs');
      const fs = new NodeFileSystem();
      const written = await writeAgentJobRecord(fs, target, base);
      expect(written).toBe(path.join(target, `${base.id}.json`));
      expect(await readFile(written, 'utf8')).toBe(formatAgentJobRecord(base));
      await writeAgentJobRecord(fs, target, { ...base, status: 'failed' });
      expect((JSON.parse(await readFile(written, 'utf8')) as AgentJobRecord).status).toBe('failed');
      expect(await readdir(target)).toEqual([`${base.id}.json`]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
