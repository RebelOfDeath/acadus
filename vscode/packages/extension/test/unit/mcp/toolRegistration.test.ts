import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startHostFixture, type HostFixture } from './support';

interface Schema {
  type?: string;
  $ref?: string;
  items?: Schema;
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: Schema;
  description?: string;
}
interface Param {
  name: string;
  schema: Schema;
  optional: boolean;
  description?: string;
}
interface CatalogTool {
  name: string;
  description: string;
  parameters: Param[];
}
interface Catalog {
  tools: CatalogTool[];
  types: Record<string, { fields: (Param & { optional: boolean })[] }>;
}
const read = (name: string): Catalog =>
  JSON.parse(
    readFileSync(join(__dirname, '..', '..', '..', '..', '..', 'tools', 'parity', name), 'utf8'),
  ) as Catalog;
const plugin = read('mcp-tools.json');
/** The tools the JetBrains plugin does not have. */
const vscodeOnly = read('mcp-tools-vscode.json');
const catalog: Catalog = { tools: [...plugin.tools, ...vscodeOnly.tools], types: plugin.types };

/** The catalog's schema with `$ref` replaced by the type's fields (the form the server sends). */
function resolve(schema: Schema): Schema {
  if (schema.$ref) {
    const type = catalog.types[schema.$ref.replace('#/types/', '')];
    if (!type) throw new Error(schema.$ref);
    const properties: Record<string, Schema> = {};
    for (const field of type.fields) {
      properties[field.name] = {
        ...resolve(field.schema),
        ...(field.description ? { description: field.description } : {}),
      };
    }
    return {
      type: 'object',
      properties,
      required: type.fields.filter((f) => !f.optional).map((f) => f.name),
    };
  }
  const out: Schema = { ...schema };
  if (schema.items) out.items = resolve(schema.items);
  if (schema.additionalProperties) out.additionalProperties = resolve(schema.additionalProperties);
  return out;
}

let f: HostFixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

describe('AcadusMcpToolRegistrationTest: tools/list against the catalogues of tools/parity', () => {
  it('lists exactly the 82 tools of the catalogues with the same names, descriptions and input schemas', async () => {
    f = await startHostFixture({});
    const { tools } = await (await f.client()).listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(catalog.tools.map((t) => t.name).sort());
    for (const entry of catalog.tools) {
      const listed = tools.find((t) => t.name === entry.name)!;
      expect(listed.description, entry.name).toBe(entry.description);
      const schema = listed.inputSchema as Schema;
      // The server adds an optional projectPath to every tool, as the IDE server did.
      const { projectPath, ...properties } = schema.properties ?? {};
      expect(projectPath, entry.name).toMatchObject({ type: 'string' });
      const expected: Record<string, Schema> = {};
      for (const param of entry.parameters) {
        expected[param.name] = {
          ...resolve(param.schema),
          ...(param.description ? { description: param.description } : {}),
        };
      }
      expect(properties, entry.name).toEqual(expected);
      expect(
        [...(schema.required ?? [])].filter((r) => r !== 'projectPath').sort(),
        entry.name,
      ).toEqual(
        entry.parameters
          .filter((p) => !p.optional)
          .map((p) => p.name)
          .sort(),
      );
      expect(schema.required ?? [], entry.name).not.toContain('projectPath');
    }
  });

  it('keeps the argument sets of the ideation, trajectory, agent, runner, experiment and implementation tools', async () => {
    f = await startHostFixture({});
    const { tools } = await (await f.client()).listTools();
    const args = (name: string): string[] =>
      Object.keys((tools.find((t) => t.name === name)!.inputSchema as Schema).properties ?? {})
        .filter((k) => k !== 'projectPath')
        .sort();
    const required = (name: string): string[] =>
      [...((tools.find((t) => t.name === name)!.inputSchema as Schema).required ?? [])].sort();
    expect(args('acadus_record_result')).toEqual(['outcome', 'runId', 'statement', 'tests']);
    expect(required('acadus_record_result')).toEqual(['outcome', 'runId', 'statement']);
    expect(args('acadus_export_run')).toEqual(['format', 'runId']);
    expect(args('acadus_idea_trajectory')).toEqual(['ideaId', 'kinds', 'limit', 'open', 'version']);
    expect(required('acadus_discuss_result')).toEqual(['resultId']);
    expect(args('acadus_agent_engines')).toEqual(['check', 'engine']);
    expect(args('acadus_check_target')).toEqual(['target']);
    expect(args('acadus_regenerate')).toEqual(['artifactId', 'params', 'producerId', 'target']);
    expect(args('acadus_run_experiment')).toEqual(['experimentId', 'rerun', 'target']);
    expect(args('acadus_implementation_feedback')).toEqual(['confirm', 'planId']);
    expect(args('acadus_status')).toEqual(['reindex']);
    const record = tools.find((t) => t.name === 'acadus_record_result')!.description!;
    expect(record).toContain('supported is false');
    expect(tools.find((t) => t.name === 'acadus_discuss_result')!.description).toContain(
      'costs money',
    );
  });

  it('has no dash punctuation in descriptions or schemas and trimmed descriptions', async () => {
    f = await startHostFixture({});
    const { tools } = await (await f.client()).listTools();
    for (const tool of tools) {
      expect(tool.description).toBe(tool.description?.trim());
      expect(`${tool.description}${JSON.stringify(tool.inputSchema)}`, tool.name).not.toMatch(
        /[\u2013\u2014]/,
      );
    }
  });
});
