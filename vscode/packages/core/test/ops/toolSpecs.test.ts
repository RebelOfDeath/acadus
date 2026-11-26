import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildToolSpecs } from '../../scripts/buildToolSpecs.mjs';
import { TOOL_HANDLERS, TOOL_SPECS } from '../../src';

const CATALOG = join(__dirname, '..', '..', '..', '..', 'docs', 'parity', 'mcp-tools.json');
const catalog = JSON.parse(readFileSync(CATALOG, 'utf8')) as {
  tools: { name: string; description: string }[];
  types: Record<string, unknown>;
};

describe('AcadusMcpToolRegistrationTest: the generated tool table', () => {
  it('is current with docs/parity/mcp-tools.json (run generate-tool-specs.mjs when it fails)', () => {
    expect(JSON.parse(JSON.stringify(TOOL_SPECS))).toEqual(buildToolSpecs(catalog));
  });

  it('testToolNamesAreUnique and every name starts with acadus_', () => {
    const names = TOOL_SPECS.map((s) => s.name);
    expect(names).toHaveLength(76);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name.startsWith('acadus_')).toBe(true);
  });

  it('testDescriptionsAreTrimmed and avoid dash punctuation', () => {
    for (const spec of TOOL_SPECS) {
      expect(spec.description, spec.name).toBe(spec.description.trim());
      expect(spec.description).not.toMatch(/\n {8}/);
      expect(spec.description + JSON.stringify(spec.inputSchema), spec.name).not.toMatch(/[–—]/);
    }
  });

  it('descriptions are byte-equal to the catalog', () => {
    const wanted = new Map(catalog.tools.map((t) => [t.name, t.description]));
    for (const spec of TOOL_SPECS) expect(spec.description).toBe(wanted.get(spec.name));
  });

  it('every tool takes the optional projectPath, and it is never required', () => {
    for (const spec of TOOL_SPECS) {
      expect(spec.inputSchema.properties.projectPath?.type, spec.name).toBe('string');
      expect(spec.inputSchema.required).not.toContain('projectPath');
    }
  });

  it('has a handler for every name that has one, and none for an unknown name', () => {
    const names = new Set(TOOL_SPECS.map((s) => s.name));
    for (const name of Object.keys(TOOL_HANDLERS)) expect(names.has(name), name).toBe(true);
  });
});
