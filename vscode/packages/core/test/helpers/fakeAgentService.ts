import type { AgentJob, AgentResult, AgentService, Operation, ResolvedRole } from '../../src';
import { NO_OPERATION } from '../../src';

export type AgentBehavior = (job: AgentJob) => AgentResult | Promise<AgentResult>;

/**
 * An {@link AgentService} for tests: it records the jobs and answers with a scripted result. Tests never call
 * a real model or agent. C4 implements the real service; this double stands in for it.
 */
export class FakeAgentService implements AgentService {
  readonly jobs: AgentJob[] = [];
  behavior: AgentBehavior = () => ({ status: 'succeeded', text: '' });

  reply(text: string): this {
    this.behavior = () => ({ status: 'succeeded', text });
    return this;
  }

  async resolve(role: string): Promise<ResolvedRole> {
    return { role, engineId: 'fake', model: null };
  }

  async run(job: AgentJob, _operation: Operation = NO_OPERATION): Promise<AgentResult> {
    this.jobs.push(job);
    return await this.behavior(job);
  }
}
