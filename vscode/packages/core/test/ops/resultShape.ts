import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface Field {
  name: string;
  schema: Schema;
  nullable: boolean;
  optional: boolean;
}
interface Schema {
  type?: string;
  $ref?: string;
  items?: Schema;
  additionalProperties?: Schema;
}
interface Catalog {
  tools: { name: string; resultType: string; resultSchema: Schema }[];
  types: Record<string, { fields: Field[] }>;
}

let loaded: Catalog | undefined;
/** Read on first use. `ACADUS_MCP_TOOLS_JSON` names the file when this module is bundled and `__dirname` no longer points here. */
function catalogData(): Catalog {
  loaded ??= JSON.parse(
    readFileSync(
      process.env['ACADUS_MCP_TOOLS_JSON'] ??
        join(__dirname, '..', '..', '..', '..', 'tools', 'parity', 'mcp-tools.json'),
      'utf8',
    ),
  ) as Catalog;
  return loaded;
}

function check(schema: Schema, value: unknown, path: string, problems: string[]): void {
  if (schema.$ref) {
    const type = catalogData().types[schema.$ref.replace('#/types/', '')];
    if (!type) {
      problems.push(`${path}: unknown type ${schema.$ref}`);
      return;
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      problems.push(`${path}: expected an object`);
      return;
    }
    const record = value as Record<string, unknown>;
    const known = new Set(type.fields.map((f) => f.name));
    for (const key of Object.keys(record)) {
      if (!known.has(key)) problems.push(`${path}.${key}: not a field of ${schema.$ref}`);
    }
    for (const field of type.fields) {
      const given = record[field.name];
      if (given === undefined) {
        if (!field.optional) problems.push(`${path}.${field.name}: missing`);
        continue;
      }
      if (given === null) {
        if (!field.nullable) problems.push(`${path}.${field.name}: null is not allowed`);
        continue;
      }
      check(field.schema, given, `${path}.${field.name}`, problems);
    }
    return;
  }
  switch (schema.type) {
    case 'string':
      if (typeof value !== 'string') problems.push(`${path}: expected a string`);
      return;
    case 'boolean':
      if (typeof value !== 'boolean') problems.push(`${path}: expected a boolean`);
      return;
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value))
        problems.push(`${path}: expected an integer`);
      return;
    case 'number':
      if (typeof value !== 'number') problems.push(`${path}: expected a number`);
      return;
    case 'array':
      if (!Array.isArray(value)) {
        problems.push(`${path}: expected an array`);
        return;
      }
      if (schema.items)
        value.forEach((item, i) => check(schema.items as Schema, item, `${path}[${i}]`, problems));
      return;
    case 'object':
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        problems.push(`${path}: expected an object`);
        return;
      }
      if (schema.additionalProperties) {
        for (const [key, item] of Object.entries(value)) {
          check(schema.additionalProperties, item, `${path}.${key}`, problems);
        }
      }
  }
}

/** The problems with `value` as the result of `tool`: wrong or extra fields, missing required fields, wrong types. Empty when it matches `tools/parity/mcp-tools.json`. */
export function resultShapeProblems(tool: string, value: unknown): string[] {
  const entry = catalogData().tools.find((t) => t.name === tool);
  if (!entry) return [`${tool}: not in the catalog`];
  const problems: string[] = [];
  if (entry.resultType === 'String') {
    if (typeof value !== 'string') problems.push(`${tool}: expected plain text`);
    return problems;
  }
  check(entry.resultSchema, value, tool, problems);
  return problems;
}

/** Fail with the list of problems unless `value` has exactly the fields the catalog gives `tool`'s result. */
export function expectResultShape(tool: string, value: unknown): void {
  const problems = resultShapeProblems(tool, value);
  if (problems.length > 0)
    throw new Error(`Result of ${tool} does not match mcp-tools.json:\n${problems.join('\n')}`);
}
