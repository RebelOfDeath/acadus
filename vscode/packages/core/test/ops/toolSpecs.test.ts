import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildToolSpecs, mergeCatalogs } from '../../scripts/buildToolSpecs.mjs';
import { TOOL_HANDLERS, TOOL_SPECS } from '../../src';

const CATALOG = join(__dirname, '..', '..', '..', '..', 'tools', 'parity', 'mcp-tools.json');
const VSCODE_ONLY = join(CATALOG, '..', 'mcp-tools-vscode.json');
interface Catalog {
  tools: { name: string; description: string }[];
  types: Record<string, unknown>;
}
const read = (file: string): Catalog => JSON.parse(readFileSync(file, 'utf8')) as Catalog;
const plugin = read(CATALOG);
const vscodeOnly = read(VSCODE_ONLY);
const catalog = mergeCatalogs(plugin, vscodeOnly) as Catalog;

describe('AcadusMcpToolRegistrationTest: the generated tool table', () => {
  it('is current with tools/parity/mcp-tools.json (run generate-tool-specs.mjs when it fails)', () => {
    expect(JSON.parse(JSON.stringify(TOOL_SPECS))).toEqual(buildToolSpecs(catalog));
  });

  it('testToolNamesAreUnique and every name starts with acadus_', () => {
    const names = TOOL_SPECS.map((s) => s.name);
    expect(plugin.tools).toHaveLength(85);
    expect(vscodeOnly.tools.map((t) => t.name)).toEqual([
      'acadus_tikz_list',
      'acadus_tikz_inspect',
      'acadus_tikz_edit',
      'acadus_tikz_render',
      'acadus_tikz_search_icons',
      'acadus_tikz_import_image',
      'acadus_slides_list',
      'acadus_slides_inspect',
      'acadus_slides_edit',
      'acadus_slides_render',
      'acadus_slides_create',
      'acadus_slides_templates',
      'acadus_slides_export',
    ]);
    expect(names).toHaveLength(98);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name.startsWith('acadus_')).toBe(true);
  });

  it('testDescriptionsAreTrimmed and avoid dash punctuation', () => {
    for (const spec of TOOL_SPECS) {
      expect(spec.description, spec.name).toBe(spec.description.trim());
      expect(spec.description).not.toMatch(/\n {8}/);
      expect(spec.description + JSON.stringify(spec.inputSchema), spec.name).not.toMatch(
        /[\u2013\u2014]/,
      );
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

  it('has exactly one handler for every one of the 98 tools (declared names equal handled names)', () => {
    const declared = TOOL_SPECS.map((s) => s.name).sort();
    expect(Object.keys(TOOL_HANDLERS).sort()).toEqual(declared);
  });

  it('keeps the toolset counts of the plugin', () => {
    const counts = new Map<string, number>();
    for (const spec of TOOL_SPECS) counts.set(spec.toolset, (counts.get(spec.toolset) ?? 0) + 1);
    expect(Object.fromEntries(counts)).toEqual({
      Provenance: 8,
      Manifest: 3,
      Regeneration: 6,
      Runner: 2,
      Manuscript: 3,
      Settings: 4,
      Overleaf: 5,
      References: 9,
      ProjectSetup: 7,
      KnowledgeBase: 11,
      Ideation: 2,
      Experiments: 6,
      Agents: 2,
      Implementation: 7,
      TextRules: 5,
      Comments: 3,
      Trajectory: 2,
      Tikz: 6,
      Slides: 7,
    });
  });
});
