import type { AcadusEventMap, AcadusEventName, EmitArgs } from '../contracts';
import { EventBusImpl } from '../runtime/EventBusImpl';

export interface RecordedEvent {
  name: AcadusEventName;
  payload: unknown;
}

/** An {@link EventBusImpl} that remembers every event emitted on it. */
export class RecordingEventBus extends EventBusImpl {
  readonly recorded: RecordedEvent[] = [];

  override emit<K extends AcadusEventName>(name: K, ...payload: EmitArgs<K>): void {
    this.recorded.push({ name, payload: payload[0] });
    super.emit(name, ...payload);
  }

  /** The payloads of the events called `name`, oldest first. */
  payloadsOf<K extends AcadusEventName>(name: K): AcadusEventMap[K][] {
    return this.recorded.filter((e) => e.name === name).map((e) => e.payload as AcadusEventMap[K]);
  }

  /** The names of the events emitted, oldest first. */
  get names(): AcadusEventName[] {
    return this.recorded.map((e) => e.name);
  }

  clear(): void {
    this.recorded.length = 0;
  }
}
