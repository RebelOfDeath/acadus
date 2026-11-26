import type { JsonSchemaNode, ToolSpec } from './ToolSpec';

/** The arguments of a call do not fit the tool's input schema. The host reports it as a protocol error (invalid params). */
export class InvalidToolArgumentsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidToolArgumentsError';
  }
}

function describeType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  return typeof value === 'object' ? 'an object' : `a ${typeof value}`;
}

/** Check `value` against the small JSON Schema subset the tool schemas use. Returns an error text, or `undefined`. */
export function checkSchema(
  path: string,
  node: JsonSchemaNode,
  value: unknown,
): string | undefined {
  switch (node.type) {
    case 'string':
      return typeof value === 'string'
        ? undefined
        : `${path} must be a string, not ${describeType(value)}.`;
    case 'boolean':
      return typeof value === 'boolean'
        ? undefined
        : `${path} must be true or false, not ${describeType(value)}.`;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        ? undefined
        : `${path} must be a number, not ${describeType(value)}.`;
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
        ? undefined
        : `${path} must be an integer, not ${describeType(value)}.`;
    case 'array': {
      if (!Array.isArray(value)) return `${path} must be an array, not ${describeType(value)}.`;
      if (!node.items) return undefined;
      for (const [index, item] of value.entries()) {
        const problem = checkSchema(`${path}[${index}]`, node.items, item);
        if (problem) return problem;
      }
      return undefined;
    }
    case 'object': {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return `${path} must be an object, not ${describeType(value)}.`;
      }
      const record = value as Record<string, unknown>;
      for (const name of node.required ?? []) {
        if (record[name] === undefined || record[name] === null) {
          return `${path}.${name} is required.`;
        }
      }
      for (const [name, child] of Object.entries(node.properties ?? {})) {
        const given = record[name];
        if (given === undefined || given === null) continue;
        const problem = checkSchema(`${path}.${name}`, child, given);
        if (problem) return problem;
      }
      if (node.additionalProperties) {
        for (const [name, given] of Object.entries(record)) {
          const problem = checkSchema(`${path}.${name}`, node.additionalProperties, given);
          if (problem) return problem;
        }
      }
      return undefined;
    }
  }
}

/**
 * Validate the raw arguments of a call against `spec` and return the arguments the handler sees: nulls of
 * nullable parameters dropped (an explicit `null` counts as not given), defaults filled in, `projectPath`
 * removed. Unknown names are ignored, as the IDE's server ignored them. Throws
 * {@link InvalidToolArgumentsError} with the first problem.
 */
export function validateArguments(
  spec: ToolSpec,
  raw: Readonly<Record<string, unknown>> | undefined,
): { args: Record<string, unknown>; projectPath: string | undefined } {
  const input = raw ?? {};
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new InvalidToolArgumentsError(`Arguments of ${spec.name} must be an object.`);
  }
  const args: Record<string, unknown> = {};
  for (const [name, node] of Object.entries(spec.inputSchema.properties)) {
    if (name === 'projectPath') continue;
    const param = spec.params.find((p) => p.name === name);
    let value = input[name];
    if (value === null && param?.nullable) value = undefined;
    if (value === undefined) {
      if (!param?.optional) {
        throw new InvalidToolArgumentsError(
          `Invalid arguments for ${spec.name}: '${name}' is required.`,
        );
      }
      if (param.default !== null && param.default !== undefined) args[name] = param.default;
      continue;
    }
    const problem = checkSchema(name, node, value);
    if (problem)
      throw new InvalidToolArgumentsError(`Invalid arguments for ${spec.name}: ${problem}`);
    args[name] = value;
  }
  const projectPath = input.projectPath;
  if (projectPath !== undefined && projectPath !== null && typeof projectPath !== 'string') {
    throw new InvalidToolArgumentsError(
      `Invalid arguments for ${spec.name}: projectPath must be a string, not ${describeType(projectPath)}.`,
    );
  }
  return { args, projectPath: projectPath ?? undefined };
}
