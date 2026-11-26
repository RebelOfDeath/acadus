import { randomInt } from 'node:crypto';
import { isMap, isScalar, parseDocument } from 'yaml';
import {
  type IdeaRef,
  ideaRefShort,
  isValidPlanId,
  type Plan,
  PLAN_STATUSES,
  type SmokeConfig,
} from '../model/implementation';

/**
 * Plans: `.acadus/plans/<id>.md`, a front matter block, a brief, an approach, acceptance criteria (with
 * the smoke configuration in a fenced `yaml smoke` block) and what is out of scope. A person edits the
 * file before approving it, so {@link parsePlan} reads what a person can plausibly leave behind.
 * Kotlin: `implementation/Plans.kt`.
 */

const SUFFIX_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'of',
  'for',
  'to',
  'and',
  'in',
  'on',
  'with',
  'is',
  'are',
  'be',
  'does',
  'do',
  'when',
  'than',
]);
const IDEA_REF = /^(idea-[a-z0-9-]+-[a-z2-7]{6})@([1-9][0-9]*)$/;
const BARE_SCALAR = /^[A-Za-z0-9_./@:+-]+$/;
const NUMBER_LIKE = /^[0-9.+-]+$/;
const RESERVED_SCALARS = new Set(['null', 'true', 'false', 'yes', 'no']);

/** The relative path of the folder that holds plans. */
export const PLANS_DIR = '.acadus/plans';

/** `.acadus/plans/<id>.md`, project-relative with `/`. */
export function planPath(id: string): string {
  return `${PLANS_DIR}/${id}.md`;
}

/** Six random characters from `[a-z0-9]`. Kotlin: `Plan.suffix`. */
export function randomSuffix(): string {
  let out = '';
  for (let i = 0; i < 6; i++) out += SUFFIX_ALPHABET.charAt(randomInt(SUFFIX_ALPHABET.length));
  return out;
}

/** Up to five words of `text` without stop words, joined by `-`, lower case, letters and digits only; `plan` when none are left. */
export function planSlug(text: string): string {
  const words = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0 && !STOP_WORDS.has(word))
    .slice(0, 5)
    .join('-');
  return words.length > 0 ? words : 'plan';
}

/** `plan-<slug>-<6 characters>`. */
export function newPlanId(title: string): string {
  return `plan-${planSlug(title)}-${randomSuffix()}`;
}

/** Scalars are written bare only when YAML would read them back as the same text. */
export function yamlScalar(value: string): string {
  const bare =
    value.length > 0 &&
    BARE_SCALAR.test(value) &&
    !RESERVED_SCALARS.has(value) &&
    !NUMBER_LIKE.test(value);
  return bare ? value : `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

function firstLine(text: string): string {
  return (text.split(/\r\n|\n|\r/)[0] ?? '').trim();
}

function bulletLine(text: string): string {
  return `- ${text.trim().replaceAll('\n', ' ')}`;
}

/** The exact text Kotlin's `Plan.render` writes: `\n` line ends and a final line end. */
export function renderPlan(plan: Plan): string {
  const lines: string[] = [];
  lines.push('---');
  lines.push(`id: ${plan.id}`);
  lines.push(`idea: ${ideaRefShort(plan.idea)}`);
  if (plan.idea.kb !== undefined && plan.idea.kb !== null) lines.push(`kb: ${plan.idea.kb}`);
  lines.push(`status: ${plan.status}`);
  lines.push(`created_at: ${plan.createdAt}`);
  lines.push(`approved_at: ${plan.approvedAt ?? 'null'}`);
  lines.push(
    `approved_by: ${plan.approvedBy !== undefined && plan.approvedBy !== null ? yamlScalar(plan.approvedBy) : 'null'}`,
  );
  lines.push('---', '');
  lines.push(`# ${firstLine(plan.title)}`, '');
  lines.push('## Brief', '');
  lines.push(plan.brief.trim(), '');
  lines.push('## Approach', '');
  lines.push(plan.approach.trim(), '');
  lines.push('## Acceptance criteria', '');
  for (const criterion of plan.acceptanceCriteria) lines.push(bulletLine(criterion));
  lines.push('');
  lines.push('Smoke configuration:', '');
  lines.push('```yaml smoke');
  lines.push(`producer: ${yamlScalar(plan.smoke.producer)}`);
  if (plan.smoke.target !== undefined && plan.smoke.target !== null) {
    lines.push(`target: ${yamlScalar(plan.smoke.target)}`);
  }
  const params = Object.entries(plan.smoke.params);
  if (params.length > 0) {
    lines.push('params:');
    for (const [key, value] of params) lines.push(`  ${yamlScalar(key)}: ${yamlScalar(value)}`);
  }
  lines.push('```', '');
  lines.push('## Out of scope', '');
  if (plan.outOfScope.length === 0) lines.push('- Nothing beyond the brief.');
  else for (const item of plan.outOfScope) lines.push(bulletLine(item));
  return `${lines.join('\n')}\n`;
}

/**
 * The text of a scalar the way a person wrote it. SnakeYAML makes dates and numbers of unquoted values and
 * Kotlin prints those; keeping the source text keeps `5.0`, `2026-10-31T09:00:00+02:00` and `0.10` as written.
 */
function scalarText(node: unknown): string | undefined {
  if (node === null || node === undefined) return undefined;
  if (isScalar(node)) {
    const scalar = node;
    if (scalar.value === null) return undefined;
    if (typeof scalar.value === 'string') return scalar.value;
    if (typeof scalar.source === 'string' && scalar.source.length > 0) return scalar.source;
    return typeof scalar.value === 'number' || typeof scalar.value === 'boolean'
      ? String(scalar.value)
      : undefined;
  }
  return undefined;
}

interface YamlMap {
  get(key: string): string | undefined;
  entries(): [string, string][];
  raw(key: string): unknown;
}

function parseYamlMap(text: string): YamlMap | undefined {
  try {
    const doc = parseDocument(text, { uniqueKeys: false });
    if (doc.errors.length > 0 || !isMap(doc.contents)) return undefined;
    const map = doc.contents;
    // Duplicate keys: the last one wins, as in SnakeYAML.
    const byKey = new Map<string, unknown>();
    for (const pair of map.items) {
      const key = scalarText(pair.key) ?? (isScalar(pair.key) ? 'null' : undefined);
      if (key !== undefined) byKey.set(key, pair.value);
    }
    return {
      get: (key) => scalarText(byKey.get(key)),
      entries: () => [...byKey.entries()].map(([k, v]) => [k, scalarText(v) ?? 'null']),
      raw: (key) => byKey.get(key),
    };
  } catch {
    return undefined;
  }
}

function timestampText(value: string | undefined): string | undefined {
  return value === undefined || value === 'null' ? undefined : value;
}

function splitSections(body: string): Map<string, string> {
  const found = [...body.matchAll(/^## (.+)$/gm)];
  const sections = new Map<string, string>();
  found.forEach((match, index) => {
    const start = match.index + match[0].length;
    const end = index + 1 < found.length ? (found[index + 1]?.index ?? body.length) : body.length;
    sections.set((match[1] ?? '').trim(), body.slice(start, end));
  });
  return sections;
}

function bullets(text: string): string[] {
  return text
    .split(/\r\n|\n|\r/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('- ') || line.startsWith('* '))
    .map((line) => line.slice(2).trim());
}

function parseSmoke(body: string): SmokeConfig | undefined {
  const match = /```yaml smoke\r?\n([\s\S]*?)```/.exec(body);
  if (!match) return undefined;
  const map = parseYamlMap(match[1] ?? '');
  if (!map) return undefined;
  const producer = (map.get('producer') ?? '').trim();
  if (producer.length === 0) return undefined;
  const target = (map.get('target') ?? '').trim();
  const params: Record<string, string> = {};
  const rawParams = map.raw('params');
  if (isMap(rawParams)) {
    for (const pair of rawParams.items) {
      const key = scalarText(pair.key) ?? 'null';
      params[key] = scalarText(pair.value) ?? 'null';
    }
  }
  return { producer, target: target.length > 0 ? target : null, params };
}

/**
 * Reads `text`. Returns `undefined` and appends the reason to `problems` when it is not a plan. Never throws.
 */
export function parsePlan(text: string, problems: string[] = []): Plan | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) {
    problems.push('The plan has no frontmatter.');
    return undefined;
  }
  const front = parseYamlMap(match[1] ?? '');
  if (!front) {
    problems.push("The plan's frontmatter is not valid YAML.");
    return undefined;
  }
  const body = match[2] ?? '';
  const found: string[] = [];
  const id = (front.get('id') ?? '').trim();
  if (!isValidPlanId(id)) found.push(`The plan id '${id}' is not plan-<slug>-<6 characters>.`);
  const ideaText = (front.get('idea') ?? '').trim();
  const ideaMatch = IDEA_REF.exec(ideaText);
  if (!ideaMatch) found.push(`The plan's idea '${ideaText}' is not <idea id>@<version>.`);
  const statusText = (front.get('status') ?? '').trim();
  const status = PLAN_STATUSES.find((s) => s === statusText);
  if (status === undefined) {
    found.push(
      `The plan's status '${front.get('status') ?? 'null'}' is not draft, approved, implemented, or abandoned.`,
    );
  }
  if (found.length > 0 || !ideaMatch || status === undefined) {
    problems.push(...found);
    return undefined;
  }
  const sections = splitSections(body);
  const smoke = parseSmoke(body);
  if (!smoke) {
    problems.push('The plan has no smoke configuration (a `yaml smoke` block with a producer).');
    return undefined;
  }
  const title = /^# (.+)$/m.exec(body)?.[1]?.trim() ?? id;
  const kb = (front.get('kb') ?? '').trim();
  const approvedBy = front.get('approved_by');
  const idea: IdeaRef = {
    idea: ideaMatch[1] ?? '',
    version: Number.parseInt(ideaMatch[2] ?? '1', 10),
    kb: kb.length > 0 ? kb : null,
  };
  return {
    id,
    idea,
    status,
    createdAt: timestampText(front.get('created_at')) ?? '',
    approvedAt: timestampText(front.get('approved_at')) ?? null,
    approvedBy: approvedBy !== undefined && approvedBy !== 'null' ? approvedBy : null,
    title,
    brief: (sections.get('Brief') ?? '').trim(),
    approach: (sections.get('Approach') ?? '').trim(),
    acceptanceCriteria: bullets(sections.get('Acceptance criteria') ?? ''),
    smoke,
    outOfScope: bullets(sections.get('Out of scope') ?? ''),
  };
}
