import type { AgentJob } from '../model/agents';

/**
 * The instruction that asks an engine with no schema-constrained output to answer in JSON anyway.
 * The agent service validates the reply against the schema whatever the engine did. Kotlin: `SchemaPrompt`.
 */
export const SchemaPrompt = {
  instruction(job: AgentJob): string | null {
    if (job.output?.type !== 'json-schema') return null;
    return `Reply with one JSON value, and nothing else, that satisfies this JSON Schema:\n${job.output.schema}`;
  },

  /** `text` followed by the instruction, or `text` alone when the job has no schema. */
  append(text: string | null | undefined, job: AgentJob): string | null {
    const instruction = SchemaPrompt.instruction(job);
    if (instruction === null) return text ?? null;
    return text === null || text === undefined || text.trim() === ''
      ? instruction
      : `${text}\n\n${instruction}`;
  },
};
