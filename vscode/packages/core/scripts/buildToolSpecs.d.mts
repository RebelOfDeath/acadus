export const PROJECT_PATH_DESCRIPTION: string;
export interface BuiltToolSpec {
  name: string;
  toolset: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required: string[] };
  params: { name: string; optional: boolean; nullable: boolean; default: unknown }[];
}
export function buildToolSpecs(catalog: {
  tools: unknown[];
  types: Record<string, unknown>;
}): BuiltToolSpec[];
