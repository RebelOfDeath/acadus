import type { Operation } from '../contracts';
import {
  type ImplementationKb,
  type KbCliResult as ImplementationKbResult,
} from '../implementation/seams';
import type { JsonObject } from '../model/json';
import { KnowledgeBaseError } from './errors';
import type { KnowledgeBaseService } from './KnowledgeBaseService';

/**
 * The knowledge base as the implementation flow of workstream C8 uses it (`ImplementationKb`): reading an
 * idea, filing proposals through `ideation suggest` and `ideation propose-edit`, and the facts needed to hand
 * acadus-kb to an agent. It is a thin view of {@link KnowledgeBaseService}; the flow builds its own commands
 * (and repeats one with `--user` when acadus-kb asks who is acting), this class runs them.
 */
export class KnowledgeBaseImplementationKb implements ImplementationKb {
  constructor(private readonly kb: KnowledgeBaseService) {}

  ideationProblem(): Promise<string | undefined> {
    return this.kb.ideationProblem();
  }

  /**
   * Runs `acadus-kb <args>`. A command that fails is a result; so is a refusal of the service (acadus-kb
   * missing, too old, or no knowledge base folder), which the seam's callers show as the failure message.
   */
  async run(args: readonly string[], operation: Operation): Promise<ImplementationKbResult> {
    try {
      const result = await this.kb.runCommand(args, operation);
      return {
        ok: result.ok,
        json: result.json as JsonObject | undefined,
        failureMessage: result.ok ? '' : result.failureMessage(),
      };
    } catch (error) {
      if (!(error instanceof KnowledgeBaseError)) throw error;
      return {
        ok: false,
        json: { status: 'failure', reason: error.message },
        failureMessage: error.message,
      };
    }
  }

  async folder(): Promise<string | undefined> {
    if (this.kb.connection().kind !== 'folder') return undefined;
    return (await this.kb.isPresent()) ? this.kb.root() : undefined;
  }

  executable(): Promise<string | undefined> {
    return this.kb.resolvedExecutable();
  }

  mcpReadOnlySupported(): Promise<boolean> {
    return this.kb.mcpReadOnlySupported();
  }
}
