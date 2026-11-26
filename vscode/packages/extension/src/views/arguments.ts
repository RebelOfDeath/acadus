/**
 * Commands of the views receive their argument in different forms: a plain id (from a caller or an agent), the node
 * of a tree view (the editor passes the clicked element), or the context object of a webview menu (the editor adds
 * the `data-vscode-context` of the row plus `webview`). These helpers read an id from any of them, so a handler
 * written by another workstream (`acadus.explainFreshness`, `acadus.propagateFromOutputs`) can accept all three.
 */

type Bag = Record<string, unknown>;

function asBag(value: unknown): Bag | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Bag)
    : undefined;
}

/** The first non-empty string among `keys` of an object argument, or the argument itself when it is a string. */
export function stringArgument(argument: unknown, ...keys: readonly string[]): string | undefined {
  if (typeof argument === 'string') return argument === '' ? undefined : argument;
  const bag = asBag(argument);
  if (!bag) return undefined;
  for (const key of keys) {
    const value = bag[key];
    if (typeof value === 'string' && value !== '') return value;
  }
  return undefined;
}

/** The producer an argument names: a string id, a Provenance or Issues node, or a menu context with `producerId`. */
export function producerIdFrom(argument: unknown): string | undefined {
  return stringArgument(argument, 'producerId');
}

/** The artifact an argument names. */
export function artifactIdFrom(argument: unknown): string | undefined {
  return stringArgument(argument, 'artifactId');
}

/** The run an argument names: a string id or a menu context with `runId`. */
export function runIdFrom(argument: unknown): string | undefined {
  return stringArgument(argument, 'runId');
}

/** The experiment an argument names. */
export function experimentIdFrom(argument: unknown): string | undefined {
  return stringArgument(argument, 'experimentId');
}
