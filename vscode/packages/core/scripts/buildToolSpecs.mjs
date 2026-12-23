/**
 * Builds the table of the tool specifications (name, description, input schema, defaults) from
 * `tools/parity/mcp-tools.json`, the 76 tools of the JetBrains plugin, and `tools/parity/mcp-tools-vscode.json`,
 * those it does not have. Used by `generate-tool-specs.mjs`, which writes
 * `src/ops/toolSpecs.ts`, and by the test that checks that file is current.
 */

export const PROJECT_PATH_DESCRIPTION =
  'Absolute path of the project folder this call acts on (any path inside it works). Needed only when several Acadus projects are open.';

/** The plugin's catalogue followed by the tools only VS Code and the CLI have. No name may be in both. */
export function mergeCatalogs(plugin, vscodeOnly) {
  const names = new Set(plugin.tools.map((tool) => tool.name));
  for (const tool of vscodeOnly.tools) {
    if (names.has(tool.name)) throw new Error(`${tool.name} is in both tool catalogues`);
  }
  return {
    tools: [...plugin.tools, ...vscodeOnly.tools],
    types: { ...plugin.types, ...vscodeOnly.types },
  };
}

/** Replace `$ref` nodes by the type they name, with each field's description folded in. */
function inline(schema, types) {
  if (Array.isArray(schema)) return schema.map((item) => inline(item, types));
  if (schema === null || typeof schema !== 'object') return schema;
  if (typeof schema.$ref === 'string') {
    const name = schema.$ref.replace('#/types/', '');
    const type = types[name];
    if (!type) throw new Error(`Unknown type ${name}`);
    const properties = {};
    const required = [];
    for (const field of type.fields) {
      const node = inline(field.schema, types);
      properties[field.name] = field.description
        ? { ...node, description: field.description }
        : node;
      if (!field.optional) required.push(field.name);
    }
    return { type: 'object', properties, required };
  }
  const out = {};
  for (const [key, value] of Object.entries(schema)) out[key] = inline(value, types);
  return out;
}

/**
 * @param {{ tools: any[]; types: Record<string, any> }} catalog parsed `mcp-tools.json`
 * @returns {Array<{ name: string; toolset: string; description: string; inputSchema: any; params: any[] }>}
 */
export function buildToolSpecs(catalog) {
  return catalog.tools.map((tool) => {
    const properties = {};
    const required = [];
    const params = [];
    for (const param of tool.parameters) {
      const node = inline(param.schema, catalog.types);
      properties[param.name] = param.description
        ? { ...node, description: param.description }
        : node;
      if (!param.optional) required.push(param.name);
      params.push({
        name: param.name,
        optional: param.optional,
        nullable: param.nullable,
        default: param.default,
      });
    }
    properties.projectPath = { type: 'string', description: PROJECT_PATH_DESCRIPTION };
    return {
      name: tool.name,
      toolset: tool.toolset.replace(/^Acadus/, '').replace(/Toolset$/, ''),
      description: tool.description,
      inputSchema: { type: 'object', properties, required },
      params,
    };
  });
}
