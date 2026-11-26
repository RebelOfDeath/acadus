import type { JsonObject, JsonValue } from '../model/json';

/** What the agent said at the end, in the shape of the `implement/v1` summary. Kotlin: `ImplementationSummary`. */
export interface ImplementationSummary {
  summary: string;
  deviations: string[];
  assumptionsChanged: string[];
  hard: string[];
  revisedStatement: string;
}

function primitiveText(value: JsonValue | undefined): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

function textOf(object: JsonObject, key: string): string {
  return (primitiveText(object[key]) ?? '').trim();
}

function listOf(object: JsonObject, key: string): string[] {
  const value = object[key];
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => primitiveText(item)?.trim())
    .filter((item): item is string => item !== undefined && item.length > 0);
}

/** Reads the agent's JSON reply loosely: missing keys are empty, list items that are not text are dropped. Kotlin: `ImplementationSummary.of`. */
export function summaryFromJson(object: JsonObject): ImplementationSummary {
  return {
    summary: textOf(object, 'summary'),
    deviations: listOf(object, 'deviations'),
    assumptionsChanged: listOf(object, 'assumptions_changed'),
    hard: listOf(object, 'hard'),
    revisedStatement: textOf(object, 'revised_statement'),
  };
}

/** The summary as `.acadus/agent-jobs/<job id>.summary.json` holds it: snake_case, compact JSON. */
export function encodeSummary(summary: ImplementationSummary): string {
  return JSON.stringify({
    summary: summary.summary,
    deviations: summary.deviations,
    assumptions_changed: summary.assumptionsChanged,
    hard: summary.hard,
    revised_statement: summary.revisedStatement,
  });
}
