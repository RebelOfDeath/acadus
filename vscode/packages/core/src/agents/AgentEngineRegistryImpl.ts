import type { AgentEngine, AgentEngineRegistry } from '../contracts/agents';
import { type Disposable, toDisposable } from '../contracts/disposable';
import type { Operation } from '../contracts/progress';
import type { EngineStatus } from '../model/agents';
import { agentMessages } from './messages';

/** The installed engines, in registration order. Kotlin: `AgentEngines` over the `agentEngine` extension point. */
export class AgentEngineRegistryImpl implements AgentEngineRegistry {
  private readonly engines: AgentEngine[] = [];

  constructor(initial: readonly AgentEngine[] = []) {
    for (const engine of initial) this.register(engine);
  }

  all(): readonly AgentEngine[] {
    return [...this.engines];
  }

  find(id: string): AgentEngine | undefined {
    return this.engines.find((engine) => engine.id === id);
  }

  ids(): string[] {
    return this.engines.map((engine) => engine.id);
  }

  register(engine: AgentEngine): Disposable {
    if (this.find(engine.id)) {
      throw new Error(`An agent engine called "${engine.id}" is already registered.`);
    }
    this.engines.push(engine);
    return toDisposable(() => {
      const index = this.engines.indexOf(engine);
      if (index >= 0) this.engines.splice(index, 1);
    });
  }

  async check(
    id: string,
    executable?: string | null,
    operation?: Operation,
  ): Promise<EngineStatus> {
    const engine = this.find(id);
    if (!engine) {
      const reason = agentMessages.unknownEngine(id, this.ids().join(', '));
      return { available: false, reason, detail: reason };
    }
    return engine.check(executable, operation);
  }
}
