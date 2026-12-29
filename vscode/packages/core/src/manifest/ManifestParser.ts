import type { JsonObject, JsonValue } from '../model/json';
import type { ManifestParseResult, ManifestProblem } from '../model/problems';
import type { ArtifactDecl, Producer, ProducerTest } from '../model/provenance';
import { IDEA_ID, KB_ID } from '../schemas/common';
import { MAX_TESTS } from '../schemas/manifest';
import { kotlinIsBlank } from '../runformat/kotlinText';
import {
  isYamlList,
  isYamlMap,
  kotlinToString,
  loadYaml,
  YamlFloat,
  type YamlMap,
  YamlSyntaxError,
  type YamlValue,
} from './yamlValues';

/**
 * Parsing of `.acadus/manifest.yaml`, version 1 and version 2. Kotlin: `ArtifactManifestParser.parseYamlContent`.
 *
 * Problems are reported per entry, as the Kotlin parser does: a bad producer, artifact or `tests` entry is
 * reported and skipped, and everything else still loads. Unknown keys are ignored. The messages are copied
 * from the Kotlin code (they appear in the Issues view and in tests).
 */

/** The producer keys manifest version 2 adds. */
const V2_KEYS = ['run', 'params', 'params_style', 'target'] as const;
const PARAMS_STYLES = ['args', 'env', 'both'] as const;

type Problems = ManifestProblem[];

function problem(problems: Problems, message: string, sourcePath: string): void {
  problems.push({ message, path: sourcePath });
}

function stringAt(map: YamlMap, key: string): string | null {
  const value = map.get(key);
  return typeof value === 'string' ? value : null;
}

/** A list of strings, or one string; other items are dropped. Kotlin: `parseStringList`. */
function parseStringList(raw: YamlValue | undefined): string[] {
  if (isYamlList(raw)) return raw.filter((item): item is string => typeof item === 'string');
  if (typeof raw === 'string') return [raw];
  return [];
}

/** A YAML value as JSON, keeping what it says. Kotlin: `toJson`. */
export function yamlToJson(value: YamlValue | undefined): JsonValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  if (value instanceof YamlFloat) {
    return Number.isFinite(value.value) ? value.value : kotlinToString(value);
  }
  if (isYamlMap(value)) {
    const out: JsonObject = {};
    for (const [k, v] of value) out[kotlinToString(k)] = yamlToJson(v);
    return out;
  }
  return value.map((item) => yamlToJson(item));
}

function parseArtifacts(
  raw: YamlValue | undefined,
  producerId: string,
  sourcePath: string,
  problems: Problems,
): ArtifactDecl[] {
  if (!isYamlList(raw)) return [];
  const artifacts: ArtifactDecl[] = [];
  for (const entry of raw) {
    if (!isYamlMap(entry)) continue;
    const kindRaw = entry.get('kind');
    const kindText = typeof kindRaw === 'string' ? kindRaw.toLowerCase() : null;

    // Multi-value shorthand: expands at parse time into individual value artifacts.
    if (kindText === 'values') {
      artifacts.push(...parseValuesShorthand(entry, producerId, sourcePath, problems));
      continue;
    }

    const id = stringAt(entry, 'id');
    if (id === null) {
      problem(problems, `Artifact in producer '${producerId}' missing 'id'`, sourcePath);
      continue;
    }
    const kind = kindText === 'figure' || kindText === 'value' ? kindText : null;
    if (kind === null) {
      problem(
        problems,
        `Artifact '${id}' has invalid kind: ${kotlinToString(kindRaw)}`,
        sourcePath,
      );
      continue;
    }
    const path = stringAt(entry, 'path');
    if (path === null) {
      problem(problems, `Artifact '${id}' missing 'path'`, sourcePath);
      continue;
    }
    artifacts.push(
      declaration(id, kind, path, stringAt(entry, 'selector'), stringAt(entry, 'format')),
    );
  }
  return artifacts;
}

function declaration(
  id: string,
  kind: 'figure' | 'value',
  path: string,
  selector: string | null,
  format: string | null,
): ArtifactDecl {
  const decl: ArtifactDecl = { id, kind, path };
  if (selector !== null) decl.selector = selector;
  if (format !== null) decl.format = format;
  return decl;
}

/**
 * Expands a `kind: values` entry into individual value artifacts:
 *
 * ```yaml
 * - kind: values
 *   path: results/metrics.json
 *   prefix: m_          # optional
 *   entries:
 *     acc:  {selector: $.accuracy, format: ".2%"}
 *     f1:   {selector: $.f1, format: ".3f"}
 * ```
 */
function parseValuesShorthand(
  entry: YamlMap,
  producerId: string,
  sourcePath: string,
  problems: Problems,
): ArtifactDecl[] {
  const path = stringAt(entry, 'path');
  if (path === null) {
    problem(problems, `'values' shorthand in producer '${producerId}' missing 'path'`, sourcePath);
    return [];
  }
  const prefix = stringAt(entry, 'prefix') ?? '';
  const entries = entry.get('entries');
  if (!isYamlMap(entries)) {
    problem(
      problems,
      `'values' shorthand in producer '${producerId}' missing 'entries'`,
      sourcePath,
    );
    return [];
  }
  const out: ArtifactDecl[] = [];
  for (const [key, value] of entries) {
    if (key === null) continue;
    if (!isYamlMap(value)) continue;
    out.push(
      declaration(
        `${prefix}${kotlinToString(key)}`,
        'value',
        path,
        stringAt(value, 'selector'),
        stringAt(value, 'format'),
      ),
    );
  }
  return out;
}

/**
 * The producer-level `values` block, a sibling of `artifacts` for producers that write one values file:
 *
 * ```yaml
 * values:
 *   path: out/metrics.json
 *   artifacts:
 *     - id: f1
 *       selector: "json:.f1"
 *       format: "%.3f"
 * ```
 */
function parseValuesBlock(
  raw: YamlValue | undefined,
  producerId: string,
  sourcePath: string,
  problems: Problems,
): ArtifactDecl[] {
  if (!isYamlMap(raw)) return [];
  const path = stringAt(raw, 'path');
  if (path === null) {
    problem(problems, `'values' block in producer '${producerId}' missing 'path'`, sourcePath);
    return [];
  }
  const entries = raw.get('artifacts');
  if (!isYamlList(entries)) return [];
  const out: ArtifactDecl[] = [];
  for (const entry of entries) {
    if (!isYamlMap(entry)) continue;
    const id = stringAt(entry, 'id');
    if (id === null) {
      problem(
        problems,
        `Artifact in 'values' block of producer '${producerId}' missing 'id'`,
        sourcePath,
      );
      continue;
    }
    out.push(
      declaration(id, 'value', path, stringAt(entry, 'selector'), stringAt(entry, 'format')),
    );
  }
  return out;
}

/** `Int` or `Long` the way Kotlin's `as? Int ?: (as? Long)?.toInt()` reads it: a `Long` is truncated to 32 bits. */
function testVersion(raw: YamlValue | undefined): number | null {
  if (typeof raw === 'number') {
    if (raw >= -2147483648 && raw <= 2147483647) return raw;
    if (raw >= -(2 ** 63) && raw < 2 ** 63) return Number(BigInt.asIntN(32, BigInt(raw)));
    return null;
  }
  if (typeof raw === 'bigint') {
    if (raw >= -(2n ** 63n) && raw < 2n ** 63n) return Number(BigInt.asIntN(32, raw));
    return null;
  }
  return null;
}

/**
 * A producer's optional `tests` list: the idea versions its runs test. A malformed entry is reported and
 * skipped, so one typo does not hide the producer.
 *
 * ```yaml
 * tests:
 *   - idea: idea-trust-calibration-probe-k3x5q2
 *     version: 2
 *     kb: kb-01jb3k9x4q8m2r7t5v6w0y1z2a   # optional
 * ```
 */
function parseTests(
  raw: YamlValue | undefined,
  producerId: string,
  sourcePath: string,
  problems: Problems,
): ProducerTest[] {
  if (raw === null || raw === undefined) return [];
  if (!isYamlList(raw)) {
    problem(problems, `'tests' in producer '${producerId}' must be a list`, sourcePath);
    return [];
  }
  const tests: ProducerTest[] = [];
  for (const [index, entry] of raw.entries()) {
    const where = `'tests' entry ${index} of producer '${producerId}'`;
    if (!isYamlMap(entry)) {
      problem(problems, `${where} is not a map`, sourcePath);
      continue;
    }
    const idea = entry.get('idea');
    if (typeof idea !== 'string') {
      problem(problems, `${where} missing 'idea'`, sourcePath);
      continue;
    }
    if (!IDEA_ID.test(idea)) {
      problem(
        problems,
        `${where} has an invalid idea id: '${idea}' (expected idea-<words>-<6 characters>)`,
        sourcePath,
      );
      continue;
    }
    const versionRaw = entry.get('version');
    if (versionRaw === null || versionRaw === undefined) {
      problem(problems, `${where} missing 'version'`, sourcePath);
      continue;
    }
    const version = testVersion(versionRaw);
    if (version === null || version < 1) {
      problem(
        problems,
        `${where} has an invalid version: ${kotlinToString(versionRaw)} (expected a positive integer)`,
        sourcePath,
      );
      continue;
    }
    const kbRaw = entry.get('kb');
    if (
      kbRaw !== null &&
      kbRaw !== undefined &&
      (typeof kbRaw !== 'string' || !KB_ID.test(kbRaw))
    ) {
      problem(
        problems,
        `${where} has an invalid kb id: ${kotlinToString(kbRaw)} (expected kb- and 26 characters, as acadus-kb id prints it)`,
        sourcePath,
      );
      continue;
    }
    const test: ProducerTest = { idea, version };
    if (typeof kbRaw === 'string') test.kb = kbRaw;
    const duplicate = tests.some(
      (t) =>
        t.idea === test.idea && t.version === test.version && (t.kb ?? null) === (test.kb ?? null),
    );
    if (!duplicate) tests.push(test);
  }
  if (tests.length > MAX_TESTS) {
    problem(
      problems,
      `Producer '${producerId}' declares ${tests.length} 'tests' entries; at most ${MAX_TESTS} are used`,
      sourcePath,
    );
    return tests.slice(0, MAX_TESTS);
  }
  return tests;
}

type RunBlock =
  | { kind: 'none' }
  | { kind: 'invalid' }
  | {
      kind: 'script';
      /** `python`, `r`, `julia`, `matlab`, `octave` or `stata`. */
      runKind: string;
      raw: JsonObject;
      script: string;
      interpreter: string;
      args: string[];
    }
  | { kind: 'other'; raw: JsonObject };

/** The run kinds besides `python` that name a `script` of the project (docs/agents/exp/manifest.md). */
export const INTERPRETED_RUN_KINDS: readonly string[] = ['r', 'julia', 'matlab', 'octave', 'stata'];

/** The kinds that get their parameters as environment variables only, so `params_style` may not be `args` or `both`. */
const ENV_ONLY_RUN_KINDS: readonly string[] = ['matlab', 'stata'];

/**
 * Version 2's `run:` block (acadus-exp's `docs/agents/exp/manifest.md`). A python block gives the script, interpreter
 * and args the built-in runner reads. The `r`, `julia`, `matlab`, `octave` and `stata` blocks give the same three fields, so the
 * script is a fingerprint input as it is for python; only acadus-exp runs them. Any other kind is kept as written. A
 * block and a producer-level `script` together are reported, and the block wins.
 */
function parseRunBlock(map: YamlMap, id: string, sourcePath: string, problems: Problems): RunBlock {
  if (!map.has('run')) return { kind: 'none' };
  const block = map.get('run');
  if (!isYamlMap(block)) {
    problem(problems, `'run' in producer '${id}' must be a map`, sourcePath);
    return { kind: 'invalid' };
  }
  if (map.has('script')) {
    problem(problems, `Producer '${id}' has both 'script' and 'run'; 'run' is used`, sourcePath);
  }
  const kind = stringAt(block, 'kind');
  if (kind === null) {
    problem(problems, `'run' in producer '${id}' missing 'kind'`, sourcePath);
    return { kind: 'invalid' };
  }
  const raw = yamlToJson(block) as JsonObject;
  if (kind !== 'python' && !INTERPRETED_RUN_KINDS.includes(kind)) return { kind: 'other', raw };
  const script = stringAt(block, 'script');
  if (script === null) {
    problem(problems, `'run' of kind ${kind} in producer '${id}' missing 'script'`, sourcePath);
    return { kind: 'invalid' };
  }
  return {
    kind: 'script',
    runKind: kind,
    raw,
    script,
    interpreter: stringAt(block, 'interpreter') ?? 'project',
    args: parseStringList(block.get('args')),
  };
}

function parseParams(
  raw: YamlValue | undefined,
  id: string,
  sourcePath: string,
  problems: Problems,
): JsonObject | null {
  if (raw === null || raw === undefined) return null;
  if (!isYamlMap(raw)) {
    problem(problems, `'params' in producer '${id}' must be a map`, sourcePath);
    return null;
  }
  return yamlToJson(raw) as JsonObject;
}

function parseParamsStyle(
  raw: YamlValue | undefined,
  id: string,
  sourcePath: string,
  problems: Problems,
): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string' || !(PARAMS_STYLES as readonly string[]).includes(raw)) {
    problem(
      problems,
      `'params_style' in producer '${id}' must be one of ${PARAMS_STYLES.join(', ')}`,
      sourcePath,
    );
    return null;
  }
  return raw;
}

function parseTarget(
  raw: YamlValue | undefined,
  id: string,
  sourcePath: string,
  problems: Problems,
): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string' || kotlinIsBlank(raw)) {
    problem(problems, `'target' in producer '${id}' must be a target name`, sourcePath);
    return null;
  }
  return raw;
}

/** `version` as the integer 1 or 2 (a float such as `2.0` counts when integral), else `null`. */
function versionNumber(version: YamlValue | undefined): number | null {
  let value: number;
  if (typeof version === 'number') value = version;
  else if (typeof version === 'bigint') return null;
  else if (version instanceof YamlFloat) value = version.value;
  else return null;
  // Kotlin: `toDouble() == toInt().toDouble()`, with `toInt` saturating at the Int range.
  const asInt = Math.trunc(
    Math.max(-2147483648, Math.min(2147483647, Number.isNaN(value) ? 0 : value)),
  );
  return value === asInt ? asInt : null;
}

/**
 * The last manifest text and its document. Every rebuild of the graph reads the manifest again, mostly unchanged, and
 * reading the YAML of a large one takes far longer than the rest. The parser copies each value it takes from the
 * document, so no caller can change it.
 */
let last: { content: string; doc: YamlValue } | undefined;

function loadManifestYaml(content: string): YamlValue {
  if (last?.content !== content) last = { content, doc: loadYaml(content) };
  return last.doc;
}

/**
 * Parse manifest text. `sourcePath` is recorded on every problem. Never throws for a manifest that is
 * readable YAML; a document that is not a mapping, or YAML that does not parse, throws
 * {@link YamlSyntaxError} (the caller reports "Failed to read manifest").
 */
export function parseManifestYaml(content: string, sourcePath: string): ManifestParseResult {
  const problems: Problems = [];
  const doc = loadManifestYaml(content);
  if (doc === null) return { producers: [], problems };
  if (!isYamlMap(doc)) {
    throw new YamlSyntaxError('the manifest must be a YAML mapping');
  }

  const version = doc.get('version');
  const number = versionNumber(version);
  if (number !== 1 && number !== 2) {
    problem(problems, `Unsupported manifest version: ${kotlinToString(version)}`, sourcePath);
  }
  // Version 2 is a superset of version 1; an unsupported version is parsed as version 2 so that a newer
  // file still shows what it can.
  const v2 = number !== 1;

  const producersList = doc.get('producers');
  if (!isYamlList(producersList)) return { producers: [], problems };
  const producers: Producer[] = [];

  for (const [index, entry] of producersList.entries()) {
    if (!isYamlMap(entry)) {
      problem(problems, `Producer at index ${index} is not a map`, sourcePath);
      continue;
    }
    const id = stringAt(entry, 'id');
    if (id === null) {
      problem(problems, `Producer at index ${index} missing 'id'`, sourcePath);
      continue;
    }

    const runBlock: RunBlock = v2
      ? parseRunBlock(entry, id, sourcePath, problems)
      : { kind: 'none' };
    if (!v2) {
      for (const key of V2_KEYS) {
        if (entry.has(key)) {
          problem(
            problems,
            `Producer '${id}' has '${key}', which needs manifest version 2`,
            sourcePath,
          );
        }
      }
    }
    if (runBlock.kind === 'invalid') continue;

    let script: string;
    if (runBlock.kind === 'script') script = runBlock.script;
    else if (runBlock.kind === 'other') script = '';
    else {
      const given = stringAt(entry, 'script');
      if (given === null) {
        problem(problems, `Producer '${id}' missing 'script'`, sourcePath);
        continue;
      }
      script = given;
    }

    const interpreter =
      runBlock.kind === 'script'
        ? runBlock.interpreter
        : (stringAt(entry, 'interpreter') ?? 'project');
    const inputs = parseStringList(entry.get('inputs'));
    const artifacts = [
      ...parseArtifacts(entry.get('artifacts'), id, sourcePath, problems),
      ...parseValuesBlock(entry.get('values'), id, sourcePath, problems),
    ];
    const args = runBlock.kind === 'script' ? runBlock.args : parseStringList(entry.get('args'));
    const env: Record<string, string> = {};
    const envRaw = entry.get('env');
    if (isYamlMap(envRaw)) {
      for (const [k, v] of envRaw) env[kotlinToString(k)] = kotlinToString(v);
    }
    const tests = parseTests(entry.get('tests'), id, sourcePath, problems);

    const producer: Producer = { id, script, interpreter, inputs, artifacts, args, env, tests };
    const cwd = stringAt(entry, 'cwd');
    if (cwd !== null) producer.cwd = cwd;
    if (runBlock.kind === 'script' || runBlock.kind === 'other') producer.run = runBlock.raw;
    if (v2) {
      const params = parseParams(entry.get('params'), id, sourcePath, problems);
      const paramsStyle = parseParamsStyle(entry.get('params_style'), id, sourcePath, problems);
      if (
        paramsStyle !== null &&
        paramsStyle !== 'env' &&
        runBlock.kind === 'script' &&
        ENV_ONLY_RUN_KINDS.includes(runBlock.runKind)
      ) {
        problem(
          problems,
          `'params_style' in producer '${id}' must be 'env' for a ${runBlock.runKind} run: parameters reach it as environment variables only`,
          sourcePath,
        );
      }
      const target = parseTarget(entry.get('target'), id, sourcePath, problems);
      if (params !== null) producer.params = params;
      if (paramsStyle !== null) producer.paramsStyle = paramsStyle;
      if (target !== null) producer.target = target;
    }
    producers.push(producer);
  }

  return { producers, problems };
}
