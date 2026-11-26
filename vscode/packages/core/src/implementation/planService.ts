import path from 'node:path';
import type { Operation } from '../contracts/progress';
import { NO_OPERATION } from '../contracts/progress';
import { AgentServiceKey } from '../contracts/agents';
import { type AcadusWorkspace, serviceKey } from '../contracts/workspace';
import type { JsonObject, JsonValue } from '../model/json';
import type { Plan, PlanStatus } from '../model/implementation';
import { PLAN_STATUSES } from '../model/implementation';
import type { AgentJob } from '../model/agents';
import { ImplementationError } from './errors';
import { readIdea, type KbIdea } from './ideas';
import { newPlanId, parsePlan, PLANS_DIR, planPath, renderPlan } from './plans';
import { loadPromptTemplate } from './promptTemplates';
import { ImplementationKbKey, ManifestReaderKey } from './seams';
import { isoSeconds, osUserName } from './util';

/** The JSON Schema of the `plan` job's reply. Kotlin: `PlanService.PLAN_SCHEMA`. */
export const PLAN_SCHEMA = JSON.stringify({
  type: 'object',
  required: ['title', 'brief', 'approach', 'acceptance_criteria', 'smoke', 'out_of_scope'],
  properties: {
    title: { type: 'string' },
    brief: { type: 'string' },
    approach: { type: ['string', 'array'] },
    acceptance_criteria: { type: 'array', items: { type: 'string' } },
    smoke: {
      type: 'object',
      required: ['producer'],
      properties: {
        producer: { type: 'string' },
        target: { type: ['string', 'null'] },
        params: { type: ['object', 'array', 'null'] },
      },
    },
    out_of_scope: { type: 'array', items: { type: 'string' } },
  },
});

/** The plan job may take this long. */
const PLAN_TIMEOUT_MS = 10 * 60_000;

/** Plans: `.acadus/plans/<id>.md`. Kotlin: `PlanService`. */
export interface PlanService {
  /** The plans that read, newest first by `created_at`. A file that does not parse is skipped. */
  list(): Promise<Plan[]>;
  /** The plan `id`, read from disk. Rejects with an {@link ImplementationError} when it is missing or does not parse. */
  load(id: string): Promise<Plan>;
  /** Writes the plan file (atomically) and raises `implementationChanged`. Returns the absolute path. */
  write(plan: Plan): Promise<string>;
  /** Drafts a plan for `ideaId` with a `plan` job and writes it as a draft. The idea must exist in the knowledge base. */
  planFromIdea(ideaId: string, operation?: Operation): Promise<Plan>;
  /** Marks a draft plan approved by `by` (the person's name), now. Reads the file first so edits are kept. */
  approve(id: string, by: string): Promise<Plan>;
  setStatus(id: string, status: PlanStatus): Promise<Plan>;
  /** The producers of the project's manifest, one line each, or a note when there are none. */
  manifestSummary(): Promise<string>;
  /** File counts by language, from extensions, skipping hidden, build and environment folders. */
  languages(): Promise<string>;
}
export const PlanServiceKey = serviceKey<PlanService>('acadus.implementation.plans');

const SKIPPED_FOLDERS = new Set([
  '.git',
  '.acadus',
  '.venv',
  'venv',
  'node_modules',
  '__pycache__',
  'build',
  'out',
  '.idea',
]);
const LANGUAGE_NAMES: Record<string, string> = {
  py: 'Python',
  ipynb: 'Jupyter notebook',
  r: 'R',
  jl: 'Julia',
  tex: 'LaTeX',
  sh: 'Shell',
  kt: 'Kotlin',
  java: 'Java',
  js: 'JavaScript',
  ts: 'TypeScript',
  rs: 'Rust',
  cpp: 'C++',
  c: 'C',
};
/** At most this many files are looked at. */
const MAX_FILES_SEEN = 20_000;

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function primitiveText(value: JsonValue | undefined): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

/** A text field, or a list of steps as a numbered list; anything else reads as empty. */
function looseText(object: JsonObject, key: string): string {
  const value = object[key];
  if (Array.isArray(value)) {
    return value
      .map((item) => primitiveText(item)?.trim())
      .filter((item): item is string => item !== undefined && item.length > 0)
      .map((item, index) => `${index + 1}. ${item}`)
      .join('\n');
  }
  return (primitiveText(value) ?? '').trim();
}

function looseList(object: JsonObject, key: string): string[] {
  const value = object[key];
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => primitiveText(item)?.trim())
    .filter((item): item is string => item !== undefined && item.length > 0);
}

/**
 * Reads a `plan` job's reply into a draft plan. Models answer a little loosely (a list of steps for the
 * approach, null for no target, `[]` for no parameters), so the reply is read with those variants accepted.
 * Kotlin: `PlanService.fromJson`.
 */
export function planFromReply(reply: JsonObject, idea: KbIdea, createdAt: string): Plan {
  const smokeObject = isObject(reply['smoke']) ? reply['smoke'] : undefined;
  const producer = (primitiveText(smokeObject?.['producer']) ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (producer.length === 0) {
    throw new ImplementationError('The plan job named no producer to run as the smoke test.');
  }
  const ref = { idea: idea.id, version: idea.version, kb: idea.kbId };
  const params: Record<string, string> = {};
  const rawParams = smokeObject?.['params'];
  if (isObject(rawParams)) {
    for (const [key, value] of Object.entries(rawParams)) {
      params[key] = primitiveText(value) ?? JSON.stringify(value);
    }
  }
  const target = (primitiveText(smokeObject?.['target']) ?? '').trim();
  const title = looseText(reply, 'title') || (idea.title.trim().length > 0 ? idea.title : idea.id);
  const shortRef = `${ref.idea}@${ref.version}`;
  return {
    id: newPlanId(title),
    idea: ref,
    status: 'draft',
    createdAt,
    approvedAt: null,
    approvedBy: null,
    title,
    brief: looseText(reply, 'brief'),
    approach: looseText(reply, 'approach'),
    acceptanceCriteria: [
      `Producer \`${producer}\` is declared in \`.acadus/manifest.yaml\` with \`tests: ${shortRef}\`.`,
      `The smoke run of \`${producer}\` (configuration below) finishes successfully through the selected runner.`,
      ...looseList(reply, 'acceptance_criteria'),
    ],
    smoke: { producer, target: target.length > 0 ? target : null, params },
    outOfScope: looseList(reply, 'out_of_scope'),
  };
}

export class PlanServiceImpl implements PlanService {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get fs() {
    return this.workspace.platform.fs;
  }

  async list(): Promise<Plan[]> {
    let entries;
    try {
      entries = await this.fs.readDir(this.workspace.resolve(PLANS_DIR));
    } catch {
      return [];
    }
    const plans: Plan[] = [];
    for (const entry of entries.filter((e) => e.name.endsWith('.md'))) {
      try {
        plans.push(await this.load(entry.name.slice(0, -3)));
      } catch {
        // A plan that does not read is left out of the list.
      }
    }
    return plans.sort((a, b) =>
      a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
    );
  }

  async load(id: string): Promise<Plan> {
    const clean = id.trim();
    const file = this.workspace.resolve(planPath(clean));
    if ((await this.fs.stat(file))?.type !== 'file') {
      throw new ImplementationError(`There is no plan ${id} in .acadus/plans/.`);
    }
    const problems: string[] = [];
    const plan = parsePlan(await this.fs.readText(file), problems);
    if (!plan) {
      throw new ImplementationError(`Plan ${id} cannot be read: ${problems.join(' ')}`);
    }
    if (plan.id !== clean) {
      throw new ImplementationError(
        `Plan ${id} has the id ${plan.id} inside; the file name and the id must match.`,
      );
    }
    return plan;
  }

  async write(plan: Plan): Promise<string> {
    const file = this.workspace.resolve(planPath(plan.id));
    await this.fs.writeFileAtomic(file, renderPlan(plan));
    this.workspace.platform.events.emit('implementationChanged', { id: plan.id });
    return file;
  }

  async planFromIdea(ideaId: string, operation: Operation = NO_OPERATION): Promise<Plan> {
    const { resources, clock } = this.workspace.platform;
    const idea = await readIdea(this.workspace.get(ImplementationKbKey), ideaId, operation);
    const template = await loadPromptTemplate(resources, 'plan');
    const prompt = template.render({
      idea_id: idea.id,
      idea_type: idea.type,
      idea_version: String(idea.version),
      idea_status: idea.status.trim().length > 0 ? idea.status : 'unknown',
      idea_statement: idea.statement,
      grounding: (idea.grounding.length > 0 ? idea.grounding : ['No grounding yet.'])
        .map((line) => `- ${line}`)
        .join('\n'),
      trajectory: (idea.trajectory.length > 0 ? idea.trajectory : ['No events.'])
        .map((line) => `- ${line}`)
        .join('\n'),
      manifest: await this.manifestSummary(),
      languages: await this.languages(),
    });
    const job: AgentJob = {
      role: 'plan',
      kind: 'completion',
      prompt,
      permissions: { profile: 'read-only', allowedTools: [], deniedTools: [] },
      output: { type: 'json-schema', schema: PLAN_SCHEMA },
      limits: { timeoutMs: PLAN_TIMEOUT_MS },
      promptTemplate: template.ref,
    };
    const result = await this.workspace.get(AgentServiceKey).run(job, operation);
    const parsed = result.parsed;
    if (result.status !== 'succeeded' || !isObject(parsed)) {
      throw new ImplementationError(
        `The plan job ${result.status.replaceAll('_', ' ')}: ${result.error ?? 'no plan came back'}`,
      );
    }
    const plan = planFromReply(parsed, idea, isoSeconds(clock));
    await this.write(plan);
    return plan;
  }

  async approve(id: string, by: string): Promise<Plan> {
    const plan = await this.load(id);
    if (plan.status === 'approved') return plan;
    if (plan.status !== 'draft') {
      throw new ImplementationError(`Plan ${id} is ${plan.status}; only a draft can be approved.`);
    }
    if (plan.brief.trim().length === 0) {
      throw new ImplementationError(
        `Plan ${id} has an empty brief. Write what to build before approving.`,
      );
    }
    const approved: Plan = {
      ...plan,
      status: 'approved',
      approvedAt: isoSeconds(this.workspace.platform.clock),
      approvedBy: by.trim().length > 0 ? by : (osUserName() ?? 'unknown'),
    };
    await this.write(approved);
    return approved;
  }

  async setStatus(id: string, status: PlanStatus): Promise<Plan> {
    if (!PLAN_STATUSES.includes(status)) {
      throw new ImplementationError(`'${String(status)}' is not a plan status.`);
    }
    const plan: Plan = { ...(await this.load(id)), status };
    await this.write(plan);
    return plan;
  }

  async manifestSummary(): Promise<string> {
    const manifest = this.workspace.resolve('.acadus', 'manifest.yaml');
    let text: string;
    try {
      text = await this.fs.readText(manifest);
    } catch {
      return '(no manifest yet)';
    }
    const parsed = this.workspace.get(ManifestReaderKey).parse(text, manifest);
    if (parsed.producers.length === 0) return '(no producers yet)';
    return parsed.producers
      .map((p) => {
        const outputs = p.artifacts.map((a) => a.id).join(', ');
        const tests =
          p.tests.length > 0
            ? `, tests ${p.tests.map((t) => `${t.idea}@${t.version}`).join(', ')}`
            : '';
        return `- ${p.id}: script ${p.script}, outputs ${outputs.length > 0 ? outputs : 'none'}${tests}`;
      })
      .join('\n');
  }

  async languages(): Promise<string> {
    const counts = new Map<string, number>();
    let seen = 0;
    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await this.fs.readDir(dir);
      } catch {
        return;
      }
      for (const entry of entries) {
        if (seen >= MAX_FILES_SEEN) return;
        const full = path.join(dir, entry.name);
        let type = entry.type;
        if (type === 'symlink') type = (await this.fs.stat(full))?.type ?? 'other';
        if (entry.type === 'symlink' && type === 'directory') continue;
        if (type === 'directory') {
          if (!SKIPPED_FOLDERS.has(entry.name)) await walk(full);
        } else if (type === 'file') {
          seen++;
          const dot = entry.name.lastIndexOf('.');
          const extension = dot >= 0 ? entry.name.slice(dot + 1).toLowerCase() : '';
          const language = Object.hasOwn(LANGUAGE_NAMES, extension)
            ? LANGUAGE_NAMES[extension]
            : undefined;
          if (language !== undefined) counts.set(language, (counts.get(language) ?? 0) + 1);
        }
      }
    };
    await walk(this.workspace.root);
    if (counts.size === 0) return '(no source files yet)';
    return [...counts.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .sort(([, a], [, b]) => b - a)
      .map(([name, count]) => `- ${name}: ${count}`)
      .join('\n');
  }
}
