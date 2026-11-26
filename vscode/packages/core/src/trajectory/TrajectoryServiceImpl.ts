import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { type AcadusWorkspace, NO_OPERATION, type Operation } from '../contracts';
import { KnowledgeBaseError } from '../kb/errors';
import { type JsonObject, isObject, scalarText } from '../kb/jsonAccess';
import { KnowledgeBaseServiceKey } from '../kb/KnowledgeBaseService';
import {
  isProjectSideEmpty,
  parseImplementationRecord,
  parseTrajectoryPlan,
  readProjectSide,
} from './ProjectSide';
import { joinTrajectory } from './TrajectoryJoin';
import type { Trajectory } from './TrajectoryModel';
import { TrajectoryError, type TrajectoryService } from './TrajectoryService';
export class TrajectoryServiceImpl implements TrajectoryService {
  constructor(private readonly workspace: AcadusWorkspace) {}

  async load(ideaId: string, operation: Operation = NO_OPERATION): Promise<Trajectory> {
    const id = ideaId.trim();
    if (id === '') {
      throw new TrajectoryError('Name the idea (an id like idea-trust-calibration-probe-k3x9q2).');
    }
    const kb = this.workspace.get(KnowledgeBaseServiceKey);
    let json: JsonObject | undefined;
    let note: string | undefined;
    try {
      const problem = await kb.ideationProblem();
      if (problem !== undefined) throw new KnowledgeBaseError(problem);
      json = await kb.ideaTrajectory(id, operation);
    } catch (error) {
      if (!(error instanceof KnowledgeBaseError)) throw error;
      note = `The knowledge base gave no trajectory (${error.message}), so only what the project holds is shown.`;
    }
    const side = await readProjectSide(this.workspace.platform.fs, this.workspace.root, id);
    if (json === undefined && isProjectSideEmpty(side)) {
      throw new TrajectoryError(
        `Nothing is known about ${id}: ${note ?? 'the knowledge base has no such idea'}, and the project holds no plan, implementation, experiment, or run for it.`,
      );
    }
    return joinTrajectory(id, json, note, side);
  }

  async ideaOfFile(file: string): Promise<string | undefined> {
    const absolute = path.isAbsolute(file) ? file : path.join(this.workspace.root, file);
    const parent = path.dirname(absolute).replaceAll('\\', '/');
    const name = path.basename(absolute);
    let text: string;
    try {
      text = await this.workspace.platform.fs.readText(absolute);
    } catch {
      return undefined;
    }
    if (parent.endsWith('.acadus/plans') && name.endsWith('.md')) {
      return parseTrajectoryPlan(text)?.idea.idea;
    }
    if (parent.endsWith('.acadus/implementations') && name.endsWith('.json')) {
      return parseImplementationRecord(text)?.idea.idea;
    }
    if (parent.endsWith('.acadus/experiments') && name.endsWith('.yaml'))
      return experimentIdea(text);
    return undefined;
  }
}

function experimentIdea(text: string): string | undefined {
  let doc: unknown;
  try {
    doc = parseYaml(text, { uniqueKeys: false });
  } catch {
    return undefined;
  }
  if (!isObject(doc)) return undefined;
  const tests = doc['tests'];
  const first: unknown = Array.isArray(tests) ? tests[0] : tests;
  if (!isObject(first)) return undefined;
  return scalarText(first['idea']);
}
