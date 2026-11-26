import {
  type AcadusWorkspace,
  type AgentCapability,
  type AgentEngine,
  type AgentEvent,
  type AgentHandle,
  type AgentJob,
  type AgentResult,
  CancellationTokenSource,
  type Clock,
  type CancellationToken,
  type Disposable,
  type EngineStatus,
  type Operation,
  SystemClock,
  toDisposable,
} from '@acadus/core';
import {
  type LanguageModelFailure,
  LanguageModelError,
  type LanguageModelPort,
} from './LanguageModelPort';

/** The id that settings use to choose this engine for a role. */
export const VSCODE_LM_ENGINE_ID = 'vscode-lm';

/**
 * Completion and structured output, and nothing else: a model behind the editor's language model API runs
 * no agent loop, edits no files and calls no tools (parity item AGT-15). The layer validates a structured
 * reply whatever an engine says.
 */
export const VSCODE_LM_CAPABILITIES: ReadonlySet<AgentCapability> = new Set<AgentCapability>([
  'completion',
  'structured_output',
]);

/** Why `job` cannot run on this engine, or `undefined` when it can. */
export function unsupportedReason(job: AgentJob): string | undefined {
  const reasons: string[] = [];
  if (job.kind === 'agentic') reasons.push('it is an agentic job');
  if ((job.mcp?.length ?? 0) > 0) reasons.push('it uses MCP servers');
  const needs = job.needs ?? [];
  for (const need of ['agentic', 'mcp', 'claude_code_skills'] as const) {
    if (needs.includes(need) && !(need === 'agentic' && job.kind === 'agentic')) {
      reasons.push(`it needs the ${need.replaceAll('_', ' ')} capability`);
    }
  }
  if (job.permissions && job.permissions.profile !== 'read-only') {
    reasons.push('it asks to change files or run programs');
  }
  if (reasons.length === 0) return undefined;
  return `The ${VSCODE_LM_ENGINE_ID} engine runs completion jobs only, and this job cannot run on it because ${reasons.join(' and ')}. Choose another engine for the ${job.role} role in the Acadus settings.`;
}

/** The text the engine shows for a failed request, naming the engine. */
export function failureMessage(
  failure: LanguageModelFailure,
  detail: string,
  role: string,
): string {
  const suffix = detail.length > 0 ? ` (${detail})` : '';
  switch (failure) {
    case 'consent-denied':
      return `The ${VSCODE_LM_ENGINE_ID} engine was not allowed to use the language model${suffix}. Allow it when VS Code asks, or choose another engine for the ${role} role.`;
    case 'blocked':
      return `The language model blocked the request from the ${VSCODE_LM_ENGINE_ID} engine${suffix}.`;
    case 'no-model':
      return `The ${VSCODE_LM_ENGINE_ID} engine found no matching language model${suffix}. Sign in to GitHub Copilot or install an extension that provides one.`;
    case 'quota':
      return `The language model reports that its usage limit is reached${suffix}. Try again later or choose another engine for the ${role} role.`;
    case 'other':
      return `The ${VSCODE_LM_ENGINE_ID} engine's language model request failed${suffix}.`;
  }
}

/** `<role>-<yyyyMMdd'T'HHmmss>-<6 random characters>`, the id of a job that has none. */
function newJobId(role: string, nowMs: number): string {
  const d = new Date(nowMs);
  const p = (n: number, width = 2) => String(n).padStart(width, '0');
  const stamp = `${p(d.getFullYear(), 4)}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const random = Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  return `${role}-${stamp}-${random}`;
}

/** The messages for a job: the system prompt first (the API has no system role), then the prompt. */
export function messagesFor(job: AgentJob): { role: 'user'; text: string }[] {
  const prompt =
    job.output?.type === 'json-schema'
      ? `${job.prompt}\n\nReply with one JSON value only, without Markdown fences or other text, that satisfies this JSON Schema:\n${job.output.schema}`
      : job.prompt;
  const system = job.systemPrompt?.trim();
  return [
    ...(system ? [{ role: 'user' as const, text: system }] : []),
    { role: 'user', text: prompt },
  ];
}

type StopReason = 'cancelled' | 'timed_out';

/** A running completion job. Streams text events and ends with exactly one result. */
class LmJobHandle implements AgentHandle {
  private readonly events: AgentEvent[] = [];
  private readonly listeners = new Set<(event: AgentEvent) => void>();
  private readonly source = new CancellationTokenSource();
  private stopReason: StopReason | undefined;
  private readonly result: Promise<AgentResult>;

  constructor(
    readonly jobId: string,
    private readonly clock: Clock,
    run: (
      emit: (event: AgentEvent) => void,
      token: CancellationToken,
      reason: () => StopReason | undefined,
    ) => Promise<AgentResult>,
  ) {
    this.result = run(
      (event) => this.emit(event),
      this.source.token,
      () => this.stopReason,
    ).then(
      (result) => {
        this.source.dispose();
        return result;
      },
      (error: unknown) => {
        this.source.dispose();
        return failed(`The ${VSCODE_LM_ENGINE_ID} engine stopped unexpectedly: ${String(error)}`);
      },
    );
  }

  private emit(event: AgentEvent): void {
    this.events.push(event);
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // A failing listener must not stop the job or the other listeners.
      }
    }
  }

  addListener(listener: (event: AgentEvent) => void): Disposable {
    for (const event of this.events) listener(event);
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  cancel(): void {
    this.stop('cancelled');
  }

  private stop(reason: StopReason): void {
    this.stopReason ??= reason;
    this.source.cancel();
  }

  async wait(
    options: { token?: Operation['token']; timeoutMs?: number | null } = {},
  ): Promise<AgentResult> {
    const cleanup: Disposable[] = [];
    const { token, timeoutMs } = options;
    if (token) {
      if (token.isCancellationRequested) this.stop('cancelled');
      else cleanup.push(token.onCancellationRequested(() => this.stop('cancelled')));
    }
    if (timeoutMs !== undefined && timeoutMs !== null && timeoutMs > 0) {
      cleanup.push(this.clock.setTimer(() => this.stop('timed_out'), timeoutMs));
    }
    try {
      return await this.result;
    } finally {
      for (const item of cleanup) item.dispose();
    }
  }
}

function failed(error: string, extra: Partial<AgentResult> = {}): AgentResult {
  return { status: 'failed', text: '', error, ...extra };
}

/** A handle whose result is already known: a refusal or a failure to start. */
function settledHandle(jobId: string, result: AgentResult): AgentHandle {
  return {
    jobId,
    addListener: () => toDisposable(() => undefined),
    cancel() {},
    wait: () => Promise.resolve(result),
  };
}

/** Wait for the next chunk, or for the token to be cancelled, whichever comes first. */
function nextOrCancelled<T>(
  iterator: AsyncIterator<T>,
  token: CancellationToken,
): Promise<IteratorResult<T> | 'cancelled'> {
  if (token.isCancellationRequested) return Promise.resolve('cancelled');
  return new Promise((resolve, reject) => {
    const subscription = token.onCancellationRequested(() => resolve('cancelled'));
    iterator.next().then(
      (value) => {
        subscription.dispose();
        resolve(value);
      },
      (error: unknown) => {
        subscription.dispose();
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/**
 * The `vscode-lm` agent engine (parity item AGT-15): completion jobs on a model behind `vscode.lm`, such as
 * GitHub Copilot's. Never the default engine; the user chooses it per role. The first request triggers the
 * editor's own consent prompt, and this engine adds none. Jobs that need tools, edits or MCP servers are
 * refused through the normal result path, never by throwing.
 */
export class VsCodeLmEngine implements AgentEngine {
  readonly id = VSCODE_LM_ENGINE_ID;
  readonly capabilities = VSCODE_LM_CAPABILITIES;

  constructor(
    private readonly port: LanguageModelPort,
    private readonly clock: Clock = new SystemClock(),
  ) {}

  async check(_executable?: string | null, _operation?: Operation): Promise<EngineStatus> {
    let models;
    try {
      models = await this.port.list();
    } catch (error) {
      const reason = `The editor could not list language models: ${error instanceof Error ? error.message : String(error)}`;
      return { available: false, reason, detail: reason };
    }
    if (models.length === 0) {
      const reason =
        'No language model is available. Sign in to GitHub Copilot or install an extension that provides one.';
      return { available: false, reason, detail: reason };
    }
    const names = models.slice(0, 3).map((m) => m.name);
    const more = models.length > names.length ? ` and ${models.length - names.length} more` : '';
    return {
      available: true,
      version: null,
      reason: null,
      detail: `${models.length} language model${models.length === 1 ? '' : 's'} available: ${names.join(', ')}${more}. Nothing was sent to check.`,
    };
  }

  submit(
    job: AgentJob,
    resolvedModel: string | null,
    _workspace?: AcadusWorkspace | null,
  ): AgentHandle {
    const jobId = job.id ?? newJobId(job.role, this.clock.now());
    const refusal = unsupportedReason(job);
    if (refusal) return settledHandle(jobId, failed(refusal));
    const model = job.model?.trim()
      ? job.model.trim()
      : resolvedModel?.trim()
        ? resolvedModel.trim()
        : null;
    return new LmJobHandle(jobId, this.clock, async (emit, token, reason) => {
      let text = '';
      const stopped = (): AgentResult => {
        if (reason() === 'timed_out') {
          return {
            status: 'timed_out',
            text,
            error: 'The agent did not finish within the time limit.',
          };
        }
        return { status: 'cancelled', text, error: 'The agent job was cancelled.' };
      };
      try {
        const stream = this.port.send({
          model,
          messages: messagesFor(job),
          justification: `Acadus runs the ${job.role} job on this model.`,
          token,
        });
        const iterator = stream[Symbol.asyncIterator]();
        for (;;) {
          const next = await nextOrCancelled(iterator, token);
          if (next === 'cancelled') {
            void iterator.return?.();
            return stopped();
          }
          if (next.done) break;
          text += next.value;
          emit({ type: 'text', text: next.value });
        }
      } catch (error) {
        if (token.isCancellationRequested) return stopped();
        if (error instanceof LanguageModelError) {
          return failed(failureMessage(error.failure, error.message, job.role), {
            text,
            ...(error.failure === 'no-model' ? { engineUnavailable: true } : {}),
          });
        }
        return failed(
          failureMessage('other', error instanceof Error ? error.message : String(error), job.role),
          { text },
        );
      }
      if (token.isCancellationRequested) return stopped();
      if (text.trim().length === 0) {
        return failed(`The language model of the ${VSCODE_LM_ENGINE_ID} engine returned no text.`);
      }
      return { status: 'succeeded', text, usage: null, changedFiles: null, transcript: null };
    });
  }
}
