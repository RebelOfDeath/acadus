import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  coerceSettingValue,
  isSettingKey,
  isUserOnly,
  restrictedConfigurationKeys,
  SETTING_KEYS,
  SETTINGS,
  settingDef,
  toConfigurationProperties,
  validateSettingValue,
} from '../../src/contracts';
import { AgentRole } from '../../src/model';
import { repoRoot } from '../guards/scan';

const settingsMd = await readFile(path.join(repoRoot, 'docs', 'parity', 'settings.md'), 'utf8');
const draft = settingsMd.slice(settingsMd.indexOf('## VS Code settings contribution draft'));

interface DraftRow {
  key: string;
  type: string;
  defaultText: string;
  scope: string;
  restricted: boolean;
}

function parseDraftTable(): DraftRow[] {
  const rows: DraftRow[] = [];
  for (const line of draft.split('\n')) {
    const m = /^\| `(acadus\.[^`]+)` \| ([^|]+) \| ([^|]+) \| (A|M|MO|R) \| (yes|no) \|/.exec(line);
    if (m) {
      rows.push({
        key: m[1]!,
        type: m[2]!.trim(),
        defaultText: m[3]!.trim(),
        scope: m[4]!,
        restricted: m[5] === 'yes',
      });
    }
  }
  return rows;
}

function parseDraftJson(): Record<string, Record<string, unknown>> {
  const start = draft.indexOf('```json');
  const end = draft.indexOf('```', start + 7);
  return JSON.parse(draft.slice(start + 7, end)) as Record<string, Record<string, unknown>>;
}

const SCOPE_NAME: Record<string, string> = {
  A: 'application',
  M: 'machine',
  MO: 'machine-overridable',
  R: 'resource',
};

/** Keys where the registry follows decision L7 (executables are machine-overridable) over the draft table (machine). */
const L7_EXECUTABLES = new Set([
  'acadus.agents.claudeCli.executablePath',
  'acadus.agents.codex.executablePath',
  'acadus.citations.claudeExecutablePath',
  'acadus.citations.arsCheckoutPath',
  'acadus.knowledgeBase.executablePath',
]);

describe('the settings registry against docs/parity/settings.md', () => {
  const rows = parseDraftTable();
  const properties = parseDraftJson();

  it('reads the 42 rows of the draft table', () => {
    expect(rows).toHaveLength(42);
  });

  it('has exactly the keys of the draft, in its order', () => {
    expect([...SETTING_KEYS]).toEqual(rows.map((r) => r.key));
  });

  it('matches type, default, scope and restriction of every row, except the L7 executables', () => {
    for (const row of rows) {
      const def = SETTINGS[row.key as keyof typeof SETTINGS];
      const jsonDef = properties[row.key]!;
      expect(def.type, row.key).toBe(jsonDef['type']);
      expect(def.default, row.key).toEqual(jsonDef['default']);
      const expectedScope = L7_EXECUTABLES.has(row.key)
        ? 'machine-overridable'
        : SCOPE_NAME[row.scope];
      expect(def.scope, row.key).toBe(expectedScope);
      expect(def.restricted, row.key).toBe(row.restricted);
    }
  });

  it('matches enums and ranges of the draft JSON', () => {
    for (const [key, jsonDef] of Object.entries(properties)) {
      const def = SETTINGS[key as keyof typeof SETTINGS] as unknown as Record<string, unknown>;
      for (const field of ['enum', 'minimum', 'maximum', 'exclusiveMinimum']) {
        expect(def[field], `${key}.${field}`).toEqual(jsonDef[field]);
      }
    }
  });

  it('generates a contribution that equals the draft JSON apart from descriptions and the L7 scopes', () => {
    const generated = toConfigurationProperties();
    expect(Object.keys(generated)).toEqual(Object.keys(properties));
    for (const [key, jsonDef] of Object.entries(properties)) {
      const own = { ...generated[key] };
      const draftCopy = { ...jsonDef };
      delete own['markdownDescription'];
      delete draftCopy['markdownDescription'];
      if (L7_EXECUTABLES.has(key)) {
        delete own['scope'];
        delete draftCopy['scope'];
        expect(generated[key]!['scope']).toBe('machine-overridable');
      }
      if (key === 'acadus.agents.roles') {
        // The draft refers to a shared definition; the generated property inlines the role schema.
        const roleSchema = {
          type: 'object',
          properties: { engine: { type: 'string' }, model: { type: 'string' } },
          additionalProperties: false,
        };
        expect(own['properties']).toEqual(
          Object.fromEntries(AgentRole.ALL.map((role) => [role, roleSchema])),
        );
        delete own['properties'];
        delete draftCopy['properties'];
      }
      expect(own, key).toEqual(draftCopy);
    }
  });

  it('lists as restricted every executable and command setting named by decision L7', () => {
    const restricted = restrictedConfigurationKeys();
    for (const key of [
      'acadus.runner.acadusExpExecutable',
      'acadus.agents.claudeCli.executablePath',
      'acadus.agents.codex.executablePath',
      'acadus.citations.claudeExecutablePath',
      'acadus.citations.arsCheckoutPath',
      'acadus.knowledgeBase.executablePath',
      'acadus.knowledgeBase.command',
      'acadus.implementation.worktreeRoot',
    ]) {
      expect(restricted, key).toContain(key);
    }
  });
});

describe('the registry itself', () => {
  it('describes every setting, with prose free of dashes', () => {
    for (const key of SETTING_KEYS) {
      const def = SETTINGS[key];
      expect(def.description.length, key).toBeGreaterThan(10);
      expect(def.description, key).not.toMatch(/[–—]| -- /);
      // `acadus.mcp.braveMode` stands for the MCP Server plugin's switch (AGT-25), which Acadus read by reflection.
      expect(def.origin.kotlin, key).toMatch(/^(Acadus\w+|McpServerSettings)\.\w+/);
    }
  });

  it('keeps the MCP tool keys of the Kotlin plugin for the settings the tools expose', () => {
    const byMcp = new Map(
      SETTING_KEYS.flatMap((key) => {
        const mcp = SETTINGS[key].origin.mcpKey;
        return mcp ? [[mcp, key] as const] : [];
      }),
    );
    const expected: Record<string, string> = {
      aiBackend: 'acadus.ai.backend',
      httpEndpointBaseUrl: 'acadus.ai.http.baseUrl',
      httpModelName: 'acadus.ai.http.model',
      claudeCliExecutablePath: 'acadus.agents.claudeCli.executablePath',
      claudeCliModel: 'acadus.ai.claudeCli.model',
      codexExecutablePath: 'acadus.agents.codex.executablePath',
      arsMode: 'acadus.citations.mode',
      arsExecutablePath: 'acadus.citations.claudeExecutablePath',
      arsCheckoutPath: 'acadus.citations.arsCheckoutPath',
      latexEngine: 'acadus.latex.engine',
      executionTimeoutSeconds: 'acadus.execution.timeoutSeconds',
      autoRegenOnSave: 'acadus.autoRegen.onSave',
      autoRegenMaxSeconds: 'acadus.autoRegen.maxSeconds',
      agentDefaultEngine: 'acadus.agents.defaultEngine',
      acadusKbExecutablePath: 'acadus.knowledgeBase.executablePath',
      manuscriptRoot: 'acadus.manuscript.root',
      latexRootDocument: 'acadus.latex.rootDocument',
      generatedValuesPath: 'acadus.latex.generatedValuesPath',
      latexPdfSync: 'acadus.latex.pdfSync',
      overleafAutoPullMinutes: 'acadus.overleaf.autoPullMinutes',
      zoteroLocalApiBaseUrl: 'acadus.zotero.localApiBaseUrl',
      zoteroAdditionalGroupIds: 'acadus.zotero.additionalGroupIds',
      zoteroBibPath: 'acadus.zotero.bibPath',
    };
    for (const [mcp, key] of Object.entries(expected)) expect(byMcp.get(mcp), mcp).toBe(key);
  });

  it('marks as choosing an executable exactly the keys the MCP tool confirms with the user', () => {
    const chooses = SETTING_KEYS.filter((k) => SETTINGS[k].origin.choosesExecutable).sort();
    expect(chooses).toEqual(
      [
        'acadus.agents.claudeCli.executablePath',
        'acadus.agents.codex.executablePath',
        'acadus.agents.defaultEngine',
        'acadus.agents.roles',
        'acadus.citations.arsCheckoutPath',
        'acadus.citations.claudeExecutablePath',
        'acadus.knowledgeBase.executablePath',
        'acadus.runner.acadusExpExecutable',
      ].sort(),
    );
  });

  it('isSettingKey and isUserOnly follow the scope', () => {
    expect(isSettingKey('acadus.latex.engine')).toBe(true);
    expect(isSettingKey('acadus.nope')).toBe(false);
    expect(isSettingKey('constructor')).toBe(false);
    expect(isUserOnly('acadus.latex.engine')).toBe(true);
    expect(isUserOnly('acadus.manuscript.root')).toBe(false);
    expect(isUserOnly('acadus.knowledgeBase.externalPath')).toBe(false);
  });
});

describe('validateSettingValue and coerceSettingValue', () => {
  it('checks types', () => {
    expect(validateSettingValue('acadus.latex.rootDocument', 5)).toMatch(/string/);
    expect(validateSettingValue('acadus.autoRegen.onSave', 'yes')).toMatch(/true or false/);
    expect(validateSettingValue('acadus.execution.timeoutSeconds', '300')).toMatch(/number/);
    expect(validateSettingValue('acadus.execution.timeoutSeconds', Number.NaN)).toMatch(/number/);
    expect(validateSettingValue('acadus.agents.roles', [])).toMatch(/object/);
    expect(validateSettingValue('acadus.agents.roles', null)).toMatch(/object/);
  });

  it('checks enums, including the empty runner kind', () => {
    expect(validateSettingValue('acadus.latex.engine', 'latexmk')).toBeUndefined();
    expect(validateSettingValue('acadus.latex.engine', 'LATEXMK')).toMatch(/one of/);
    expect(validateSettingValue('acadus.runner.kind', '')).toBeUndefined();
    expect(validateSettingValue('acadus.runner.default', '')).toMatch(/one of/);
  });

  it('checks ranges and exclusive minimums', () => {
    expect(validateSettingValue('acadus.execution.timeoutSeconds', 0)).toMatch(/at least 1/);
    expect(validateSettingValue('acadus.execution.timeoutSeconds', 3601)).toMatch(/at most 3600/);
    expect(validateSettingValue('acadus.execution.timeoutSeconds', 1.5)).toMatch(/integer/);
    expect(validateSettingValue('acadus.overleaf.autoPullMinutes', 0)).toBeUndefined();
    expect(validateSettingValue('acadus.knowledgeBase.budgetUsd', 0)).toMatch(/above 0/);
    expect(validateSettingValue('acadus.knowledgeBase.budgetUsd', 0.01)).toBeUndefined();
    expect(validateSettingValue('acadus.knowledgeBase.budgetUsd', -1)).toMatch(/above 0/);
  });

  it('checks the roles object', () => {
    expect(validateSettingValue('acadus.agents.roles', {})).toBeUndefined();
    expect(
      validateSettingValue('acadus.agents.roles', { rewrite: { engine: 'codex-cli', model: 'x' } }),
    ).toBeUndefined();
    expect(validateSettingValue('acadus.agents.roles', { dance: {} })).toMatch(/unknown role/);
    expect(validateSettingValue('acadus.agents.roles', { plan: { color: 'red' } })).toMatch(
      /unknown field/,
    );
    expect(validateSettingValue('acadus.agents.roles', { plan: { engine: 3 } })).toMatch(/string/);
    expect(validateSettingValue('acadus.agents.roles', { plan: 'x' })).toMatch(/must be an object/);
  });

  it('coerces invalid input to the default and keeps valid input', () => {
    expect(coerceSettingValue('acadus.latex.engine', 'nonsense')).toBe('latexmk');
    expect(coerceSettingValue('acadus.latex.engine', 'xelatex')).toBe('xelatex');
    expect(coerceSettingValue('acadus.latex.engine', undefined)).toBe('latexmk');
    expect(coerceSettingValue('acadus.execution.timeoutSeconds', -4)).toBe(300);
    expect(settingDef('acadus.zotero.localApiBaseUrl').default).toBe('http://127.0.0.1:23119');
  });
});
