/**
 * The user-visible texts of the agent layer, copied from `AcadusBundle.properties` of the plugin
 * (`agent.error.*`). `{0}` style placeholders became function parameters.
 */
export const agentMessages = {
  unknownEngine: (id: string, installed: string): string =>
    `No agent engine called "${id}" is installed. Installed engines: ${installed}.`,
  engineUnavailable: (engine: string, reason: string, role: string): string =>
    `The agent engine "${engine}" is not available: ${reason}. Change the engine for the "${role}" role in the Acadus agent settings (acadus.agents.roles), or fix the engine.`,
  engineNotInstalled: (engine: string, role: string, installed: string): string =>
    `The agent engine "${engine}" for the "${role}" role is not installed. Installed engines: ${installed}. Change it in the Acadus agent settings (acadus.agents.roles).`,
  missingCapabilities: (engine: string, role: string, missing: string): string =>
    `The agent engine "${engine}" cannot run this ${role} job: it lacks ${missing}. Choose another engine for the "${role}" role in the Acadus agent settings (acadus.agents.roles).`,
  invalidSchema: (role: string): string =>
    `The ${role} job has an output schema that is not valid JSON.`,
  noJson: 'The reply was not JSON.',
  schemaViolation: (violations: string): string =>
    `The reply does not match the expected JSON shape: ${violations}`,
  timedOut: (seconds: number): string => `The agent did not finish within ${seconds} seconds.`,
  cancelled: 'The agent job was cancelled.',
  failed: (engine: string): string => `The agent job failed: ${engine}`,
  realEngineForbidden: (engine: string, variable: string): string =>
    `The agent engine "${engine}" was not started: ${variable} is set, which forbids every engine that reaches a model (a paid call or a network request). Only registered fake engines run.`,
  threw: (engine: string, message: string): string =>
    `The agent engine "${engine}" raised an error: ${message}`,
} as const;
