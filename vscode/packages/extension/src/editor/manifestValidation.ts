import Ajv, { type ErrorObject, type ValidateFunction } from 'ajv';
import { LineCounter, parseDocument, isMap, isScalar, isSeq, type Document, type Node } from 'yaml';

/**
 * Validation of `.acadus/manifest.yaml` against the bundled JSON Schema (parity items PRV-16, DSK-03), for
 * the case that the Red Hat YAML extension is not installed and does not do it. Pure: text and schema in,
 * problems with line and column ranges out.
 */

export interface ManifestIssue {
  readonly severity: 'error' | 'warning';
  readonly message: string;
  /** Zero-based positions, as the editor uses them. */
  readonly start: { readonly line: number; readonly character: number };
  readonly end: { readonly line: number; readonly character: number };
  /** `yaml-syntax`, or the schema keyword that failed (`required`, `enum`, ...). */
  readonly code: string;
}

let compiled: { schema: unknown; validate: ValidateFunction } | undefined;

/** The validator for `schema`, compiled once per schema object. */
function validatorFor(schema: unknown): ValidateFunction {
  if (compiled && compiled.schema === schema) return compiled.validate;
  const ajv = new Ajv({ allErrors: true, strict: false, allowUnionTypes: true, verbose: true });
  const validate = ajv.compile(schema as object);
  compiled = { schema, validate };
  return validate;
}

function pathSegments(instancePath: string): (string | number)[] {
  if (instancePath === '') return [];
  return instancePath
    .slice(1)
    .split('/')
    .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'))
    .map((part) => (/^\d+$/.test(part) ? Number(part) : part));
}

interface Located {
  readonly start: number;
  readonly end: number;
}

function rangeOf(node: Node | null | undefined): Located | undefined {
  const range = node?.range;
  return range ? { start: range[0], end: range[1] } : undefined;
}

/** The node at a path, or the nearest ancestor that exists. */
function nodeAt(doc: Document, segments: readonly (string | number)[]): Node | undefined {
  for (let length = segments.length; length >= 0; length -= 1) {
    const node = doc.getIn(segments.slice(0, length), true) as Node | undefined;
    if (node) return node;
  }
  return doc.contents as Node | undefined;
}

/** The key node of `key` in the map at `segments`, for errors about a property that must not be there. */
function keyNodeAt(
  doc: Document,
  segments: readonly (string | number)[],
  key: string,
): Node | undefined {
  const parent = doc.getIn(segments, true);
  if (!isMap(parent)) return undefined;
  const pair = parent.items.find((item) => isScalar(item.key) && String(item.key.value) === key);
  return isScalar(pair?.key) ? pair.key : undefined;
}

function lineEnd(text: string, from: number): number {
  const end = text.indexOf('\n', from);
  const stop = end === -1 ? text.length : end;
  return stop > from && text.charCodeAt(stop - 1) === 13 ? stop - 1 : stop;
}

function describeType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'a list';
  if (typeof value === 'object') return 'a map';
  return typeof value === 'string' ? `'${value}'` : `${value as number | boolean | undefined}`;
}

/** The branch requirements of an `anyOf` whose branches are all `required` lists: `script`, `run`. */
function requiredNames(schema: unknown): string[] | undefined {
  if (!Array.isArray(schema)) return undefined;
  const names: string[] = [];
  for (const branch of schema as { required?: unknown; anyOf?: unknown }[]) {
    if (Array.isArray(branch.required)) names.push(...(branch.required as string[]));
    else if (branch.anyOf !== undefined) names.push(...(requiredNames(branch.anyOf) ?? []));
    else return undefined;
  }
  return names;
}

function messageFor(error: ErrorObject): string {
  const name = error.instancePath.split('/').filter(Boolean).pop();
  const where = name !== undefined && !/^\d+$/.test(name) ? `'${name}' ` : '';
  const data: unknown = error.data;
  switch (error.keyword) {
    case 'required':
      return `Missing required property '${String(error.params['missingProperty'])}'.`;
    case 'enum': {
      const allowed = (error.params['allowedValues'] as unknown[]).map(String).join(', ');
      return `${where}must be one of ${allowed} (found ${describeType(data)}).`;
    }
    case 'type':
      return `${where}must be ${String(error.params['type'])
        .replace(/^object$/, 'a map')
        .replace(/^array$/, 'a list')} (found ${describeType(data)}).`;
    case 'pattern':
      return `${where}${describeType(data)} does not match ${String(error.params['pattern'])}.`;
    case 'additionalProperties':
      return `Unknown property '${String(error.params['additionalProperty'])}'.`;
    case 'maxItems':
      return `${where}has more than ${String(error.params['limit'])} entries.`;
    case 'anyOf': {
      const names = requiredNames(error.schema);
      return names
        ? `Needs one of: ${names.join(', ')}.`
        : `${where}does not match any allowed form.`;
    }
    default:
      return `${where}${error.message ?? 'is not valid'}.`;
  }
}

/** Whether `error` was raised inside the alternatives of `composite` (same entry, a branch of its schema). */
function insideBranch(error: ErrorObject, composite: ErrorObject): boolean {
  return (
    error !== composite &&
    error.instancePath.startsWith(composite.instancePath) &&
    error.schemaPath.startsWith(`${composite.schemaPath}/`)
  );
}

/** The index of the branch of `composite` that `error` belongs to. */
function branchOf(error: ErrorObject, composite: ErrorObject): number {
  return Number(error.schemaPath.slice(composite.schemaPath.length + 1).split('/')[0]);
}

/**
 * Ajv reports every branch of a `oneOf` or `anyOf` that failed. A `oneOf` keeps the errors of the branch with
 * the fewest (the one the entry is closest to), and an `anyOf` of required properties becomes one message that
 * names them. The composite error itself is dropped when its branches say more.
 */
function foldAlternatives(errors: readonly ErrorObject[]): ErrorObject[] {
  const dropped = new Set<ErrorObject>();
  for (const composite of errors) {
    if (composite.keyword === 'anyOf') {
      if (requiredNames(composite.schema) === undefined) continue;
      for (const error of errors) if (insideBranch(error, composite)) dropped.add(error);
    } else if (composite.keyword === 'oneOf') {
      const branches = errors.filter((error) => insideBranch(error, composite));
      if (branches.length === 0) continue;
      const counts = new Map<number, number>();
      for (const error of branches) {
        const index = branchOf(error, composite);
        counts.set(index, (counts.get(index) ?? 0) + 1);
      }
      const best = [...counts.entries()].sort((a, b) => a[1] - b[1] || a[0] - b[0])[0]?.[0];
      dropped.add(composite);
      for (const error of branches) if (branchOf(error, composite) !== best) dropped.add(error);
    }
  }
  return errors.filter((error) => !dropped.has(error));
}

/**
 * The problems of a manifest text: YAML syntax errors, then schema violations. A schema violation is placed on
 * the value that is wrong, on the key of a property that is not allowed, and for a missing property on the
 * first line of the entry that lacks it. The sub-errors that an `anyOf` of required properties produces are
 * folded into one message.
 */
export function validateManifest(text: string, schema: unknown): ManifestIssue[] {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter, prettyErrors: false, keepSourceTokens: false });
  const position = (offset: number) => {
    const { line, col } = lineCounter.linePos(Math.min(offset, text.length));
    return { line: line - 1, character: col - 1 };
  };
  const issue = (
    located: Located | undefined,
    message: string,
    code: string,
    severity: 'error' | 'warning' = 'error',
  ): ManifestIssue => {
    const start = located?.start ?? 0;
    const end = Math.max(located?.end ?? start, start);
    return { severity, message, code, start: position(start), end: position(end) };
  };

  const issues: ManifestIssue[] = doc.errors.map((error) =>
    issue(
      { start: error.pos[0], end: error.pos[1] },
      error.message.split('\n')[0] ?? '',
      'yaml-syntax',
    ),
  );
  if (issues.length > 0) return issues;

  const validate = validatorFor(schema);
  const data: unknown = doc.toJS();
  if (validate(data)) return [];
  const errors = foldAlternatives(validate.errors ?? []);
  const seen = new Set<string>();
  for (const error of errors) {
    const segments = pathSegments(error.instancePath);
    let located: Located | undefined;
    if (error.keyword === 'required' || error.keyword === 'anyOf') {
      const node = nodeAt(doc, segments);
      const range = rangeOf(node);
      located = range ? { start: range.start, end: lineEnd(text, range.start) } : undefined;
      // A `- ` list entry starts before its map; point at the first key's line.
      if (isSeq(node)) located = undefined;
    } else if (error.keyword === 'additionalProperty' || error.keyword === 'additionalProperties') {
      located = rangeOf(
        keyNodeAt(doc, segments, String(error.params['additionalProperty'])) ??
          nodeAt(doc, segments),
      );
    } else {
      located = rangeOf(nodeAt(doc, segments));
    }
    const message = messageFor(error);
    const key = `${located?.start}:${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    issues.push(issue(located, message, error.keyword));
  }
  return issues.sort(
    (a, b) => a.start.line - b.start.line || a.start.character - b.start.character,
  );
}
