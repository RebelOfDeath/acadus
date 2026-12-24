import { z } from 'zod';
import { AGENT_JOB_RECORD_SCHEMA } from '../model/agents';

/**
 * `.acadus/agent-jobs/<job id>.json`, `acadus-agent-job/1` (Kotlin: `AgentJobRecord`). camelCase.
 * The Kotlin writer includes properties that hold their default (`schema`, `mcpServers: []`) and
 * leaves nulls out, so a file may lack every nullable key; the reader (`ignoreUnknownKeys`) keeps
 * to this list and the schema keeps unknown keys. The output has the defaults filled in.
 */
export const agentJobRecordSchema = z.looseObject({
  schema: z.string().default(AGENT_JOB_RECORD_SCHEMA),
  id: z.string(),
  role: z.string(),
  kind: z.string(),
  engine: z.string(),
  model: z.string().nullish(),
  promptTemplateId: z.string().nullish(),
  promptTemplateVersion: z.number().int().nullish(),
  permissionProfile: z.string(),
  workspace: z.string().nullish(),
  mcpServers: z.array(z.string()).default([]),
  status: z.string(),
  startedAt: z.string(),
  finishedAt: z.string(),
  durationMs: z.number().int(),
  inputTokens: z.number().int().nullish(),
  outputTokens: z.number().int().nullish(),
  cacheReadTokens: z.number().int().nullish(),
  cacheCreationTokens: z.number().int().nullish(),
  costUsd: z.number().nullish(),
  turns: z.number().int().nullish(),
  changedFiles: z.array(z.string()).nullish(),
  transcript: z.string().nullish(),
  error: z.string().nullish(),
});

/**
 * `.acadus/agent-jobs/<job id>.summary.json` (DSK-14): the implementing agent's structured summary,
 * snake_case, kept next to the job record. It is not a job record: a reader that lists job records
 * must skip `*.summary.json` files (decision L1). The reader of the summary is lenient (a missing key
 * is empty), so every key defaults.
 */
export const implementationSummaryFileSchema = z.looseObject({
  summary: z.string().default(''),
  deviations: z.array(z.string()).default([]),
  assumptions_changed: z.array(z.string()).default([]),
  hard: z.array(z.string()).default([]),
  revised_statement: z.string().default(''),
});

export type AgentJobRecordFile = z.infer<typeof agentJobRecordSchema>;
export type ImplementationSummaryFileData = z.infer<typeof implementationSummaryFileSchema>;
