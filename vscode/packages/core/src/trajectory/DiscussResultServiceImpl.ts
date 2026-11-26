import { type AcadusWorkspace, NO_OPERATION, type Operation } from '../contracts';
import type { AcadusKbResult } from '../kb/AcadusKbCli';
import { KnowledgeBaseError } from '../kb/errors';
import { KnowledgeBaseServiceKey } from '../kb/KnowledgeBaseService';
import {
  type DiscussResultInfo,
  DiscussResultError,
  type DiscussResultService,
  type ResultFacts,
  buildResultSeed,
  sessionRoute,
} from './DiscussResult';

export class DiscussResultServiceImpl implements DiscussResultService {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get kb() {
    return this.workspace.get(KnowledgeBaseServiceKey);
  }

  problem(): Promise<string | undefined> {
    return this.kb.ideationProblem();
  }

  async seedText(facts: ResultFacts, operation: Operation = NO_OPERATION): Promise<string> {
    let details;
    try {
      details = await this.kb.resultDetails(facts.resultId, operation);
    } catch {
      details = undefined;
    }
    return buildResultSeed(facts, details);
  }

  async start(facts: ResultFacts, operation: Operation = NO_OPERATION): Promise<DiscussResultInfo> {
    const problem = await this.problem();
    if (problem !== undefined) throw new DiscussResultError(problem);
    const seed = await this.seedText(facts, operation);
    let started;
    try {
      started = await this.kb.startSession(`Discuss ${facts.resultId}`, seed, operation);
    } catch (error) {
      if (error instanceof KnowledgeBaseError) throw new DiscussResultError(error.message);
      throw error;
    }
    return {
      success: true,
      resultId: facts.resultId,
      sessionId: started.id,
      route: sessionRoute(started.id),
      seeded: started.seeded,
      seedSent: false,
      seedText: seed,
      message: started.seeded
        ? `Started session ${started.id}, seeded with the result.`
        : `Started session ${started.id}. This acadus-kb cannot seed a session, so the result is not in it yet: sending it as the first turn calls a model.`,
    };
  }

  async estimate(
    session: string,
    seed: string,
    operation: Operation = NO_OPERATION,
  ): Promise<number | undefined> {
    try {
      return await this.kb.sayEstimateUsd(session, seed, operation);
    } catch {
      return undefined;
    }
  }

  async sendSeed(
    session: string,
    seed: string,
    operation: Operation = NO_OPERATION,
  ): Promise<AcadusKbResult> {
    const problem = await this.problem();
    if (problem !== undefined) throw new DiscussResultError(problem);
    try {
      return await this.kb.say(session, seed, operation);
    } catch (error) {
      if (error instanceof KnowledgeBaseError) throw new DiscussResultError(error.message);
      throw error;
    }
  }
}
