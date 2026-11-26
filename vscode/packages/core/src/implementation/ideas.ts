import type { Operation } from '../contracts/progress';
import type { JsonObject, JsonValue } from '../model/json';
import { ImplementationError } from './errors';
import type { ImplementationKb, KbCliResult } from './seams';

/** What the flow reads of an idea: the fields a plan needs. Kotlin: `KnowledgeBaseService.KbIdea`. */
export interface KbIdea {
  id: string;
  type: string;
  title: string;
  statement: string;
  status: string;
  version: number;
  /** The knowledge base's id (`kb-...`), from the idea's `ref`, when acadus-kb reported one. */
  kbId: string | null;
  /** One line per accepted grounding entry: target, relation and the quote. */
  grounding: string[];
  /** One line per event of the idea's trajectory, oldest first. */
  trajectory: string[];
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The text of a primitive, as kotlinx's `contentOrNull` gives it; the empty string for anything else. */
function text(object: JsonObject | undefined, key: string): string {
  const value = object?.[key];
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function intOf(value: JsonValue | undefined): number | undefined {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && /^[+-]?\d+$/.test(value.trim())) {
    return Number.parseInt(value.trim(), 10);
  }
  return undefined;
}

async function requireIdeation(kb: ImplementationKb): Promise<void> {
  const problem = await kb.ideationProblem();
  if (problem !== undefined) throw new ImplementationError(problem);
}

/**
 * `acadus-kb ideation show ID` and `ideation trajectory ID`, folded into a {@link KbIdea}. Throws an
 * {@link ImplementationError} with the reason when the idea cannot be read. Kotlin: `KnowledgeBaseService.idea`.
 */
export async function readIdea(
  kb: ImplementationKb,
  id: string,
  operation: Operation,
): Promise<KbIdea> {
  await requireIdeation(kb);
  const clean = id.trim();
  if (clean.length === 0) {
    throw new ImplementationError(
      'Name the idea (an id like idea-trust-calibration-probe-k3x9q2).',
    );
  }
  const show = await kb.run(['ideation', 'show', clean], operation);
  const body = show.json;
  if (!show.ok || body === undefined) {
    throw new ImplementationError(
      `Idea ${clean} was not found in the knowledge base: ${show.failureMessage}`,
    );
  }
  const current = isObject(body['current']) ? body['current'] : undefined;
  const front = isObject(body['frontmatter']) ? body['frontmatter'] : undefined;
  const ref = text(body, 'ref');
  const grounding = (Array.isArray(body['grounding']) ? body['grounding'] : [])
    .filter(isObject)
    .map((g) => `${text(g, 'target')} (${text(g, 'relation')}): "${text(g, 'evidence')}"`);
  const trajectoryRun = await kb.run(['ideation', 'trajectory', clean], operation);
  const events = trajectoryRun.json?.['events'];
  const trajectory = (Array.isArray(events) ? events : []).filter(isObject).map((event) => {
    const kind = text(event, 'kind');
    const detail =
      ['statement', 'outcome', 'title', 'status', 'target']
        .map((key) => text(event, key))
        .find((value) => value.trim().length > 0) ?? '';
    return `${text(event, 'at')} ${kind} ${detail}`.trim();
  });
  const statement = text(current, 'statement');
  const type = text(current, 'type');
  return {
    id: clean,
    type: type.trim().length > 0 ? type : text(front, 'type'),
    title: text(front, 'title'),
    statement: statement.trim().length > 0 ? statement : text(front, 'statement'),
    status: text(front, 'status'),
    version: intOf(current?.['version']) ?? intOf(front?.['version']) ?? 1,
    kbId: /^acadus-kb:(kb-[0-9a-z]+)\//.exec(ref)?.[1] ?? null,
    grounding,
    trajectory,
  };
}

/**
 * Runs a command that records who acted. acadus-kb takes the name from `--user`, then `ACADUS_USER`, then the
 * knowledge base repository's `user.email`. When it finds none ("who is acting?"), the project's own git
 * `user.email` is passed as `--user` and the command repeated once; with no such email the refusal is returned as it is.
 */
async function asSomeone(
  kb: ImplementationKb,
  gitEmail: () => Promise<string>,
  args: string[],
  operation: Operation,
): Promise<KbCliResult> {
  let result = await kb.run(args, operation);
  if (!result.ok && result.failureMessage.includes('who is acting')) {
    const email = await gitEmail().catch(() => '');
    if (email.length > 0) result = await kb.run([...args, `--user=${email}`], operation);
  }
  return result;
}

/**
 * `acadus-kb ideation suggest`: files an `ideation-suggest` proposal for a person to accept or drop. It never
 * creates the idea. Every value is a `--flag=value`, so one that starts with `-` is never read as a flag.
 */
export async function fileSuggestion(
  kb: ImplementationKb,
  gitEmail: () => Promise<string>,
  parts: { type: string; title: string; statement: string; rationale: string },
  operation: Operation,
): Promise<KbCliResult> {
  await requireIdeation(kb);
  return asSomeone(
    kb,
    gitEmail,
    [
      'ideation',
      'suggest',
      `--type=${parts.type}`,
      `--title=${parts.title}`,
      `--statement=${parts.statement}`,
      `--rationale=${parts.rationale}`,
    ],
    operation,
  );
}

/** `acadus-kb ideation propose-edit IDEA`: files an `ideation-edit` proposal. It never changes the idea. */
export async function fileEdit(
  kb: ImplementationKb,
  gitEmail: () => Promise<string>,
  parts: { ideaId: string; statement: string; rationale: string },
  operation: Operation,
): Promise<KbCliResult> {
  await requireIdeation(kb);
  return asSomeone(
    kb,
    gitEmail,
    [
      'ideation',
      'propose-edit',
      parts.ideaId,
      `--rationale=${parts.rationale}`,
      `--statement=${parts.statement}`,
    ],
    operation,
  );
}
