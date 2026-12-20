/** A JSON Schema node as the tool input schemas use them (type, items, properties, required, additionalProperties, description). */
export interface JsonSchemaNode {
  type: 'string' | 'integer' | 'number' | 'boolean' | 'array' | 'object';
  description?: string;
  items?: JsonSchemaNode;
  properties?: Record<string, JsonSchemaNode>;
  required?: string[];
  additionalProperties?: JsonSchemaNode;
}

/** One declared parameter of a tool, with what the dispatcher needs to fill in and clean up arguments. */
export interface ParamSpec {
  name: string;
  /** Has a default or is nullable: the caller may leave it out. */
  optional: boolean;
  /** An explicit `null` counts as not given. */
  nullable: boolean;
  /** The Kotlin default, `null` when there is none. */
  default: unknown;
}

/**
 * The public face of one tool: the exact name, description and input schema of `tools/parity/mcp-tools.json`
 * plus the optional `projectPath` every tool takes (parity item AGT-22). Generated into `toolSpecs.ts`.
 */
export interface ToolSpec {
  readonly name: string;
  readonly toolset: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: 'object';
    readonly properties: Readonly<Record<string, JsonSchemaNode>>;
    readonly required: readonly string[];
  };
  readonly params: readonly ParamSpec[];
}
