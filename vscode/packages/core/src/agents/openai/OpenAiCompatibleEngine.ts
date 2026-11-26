import { AcadusConfigKey } from '../../config/AcadusConfig';
import type { AcadusWorkspace } from '../../contracts';
import type { AgentEngine } from '../../contracts/agents';
import type { Operation } from '../../contracts/progress';
import type {
  AgentCapability,
  AgentEvent,
  AgentJob,
  AgentResult,
  AgentUsage,
  EngineStatus,
} from '../../model/agents';
import type { JsonValue } from '../../model/json';
import { CompletableAgentHandle } from '../CompletableAgentHandle';
import { parseSchema } from '../JsonSchemaSubset';
import { SchemaPrompt } from '../SchemaPrompt';
import { cleanText, parseEndpoint, publicEndpoint } from './EndpointScrub';

const COST_HEADER = 'x-litellm-response-cost';
const DEFAULT_TEMPERATURE = 0.2;
const DEFAULT_TIMEOUT_S = 60;
const CHECK_TIMEOUT_MS = 15_000;
const TIMEOUT_SLACK_MS = 5_000;
const MAX_RETRIES = 2;
const MAX_ADJUSTMENTS = 6;
const MAX_RETRY_AFTER_MS = 30_000;
const MESSAGE_LIMIT = 400;
const FORMAT_STATUSES = new Set([400, 404, 422]);
const FORMAT_WORDS = [
  'response_format',
  'json_schema',
  'json_object',
  'structured output',
  'json mode',
];
const META_KEYS = new Set(['$schema', '$id']);
const UNREACHABLE_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

const NO_ENDPOINT =
  'no endpoint is configured (the Acadus settings acadus.ai.http.baseUrl and acadus.ai.http.model, or acadus.ai.http.base-url in .acadus/acadus.conf)';
const BAD_ENDPOINT = 'the configured endpoint is not a valid http or https URL';

/** The response formats, from the strongest guarantee to none. */
type Rung = 'json_schema' | 'json_object' | 'text';

/** What an endpoint taught us about a model. */
interface Quirks {
  rung: Rung;
  tokenParam: 'max_tokens' | 'max_completion_tokens';
  dropTemperature: boolean;
}

/** Endpoints and models seen so far in this process; the format that worked is remembered until the window closes. */
const remembered = new Map<string, Quirks>();

function quirksFor(baseUrl: string, model: string): Quirks {
  const key = `${publicEndpoint(baseUrl)}|${model}`;
  let quirks = remembered.get(key);
  if (!quirks) {
    quirks = { rung: 'json_schema', tokenParam: 'max_tokens', dropTemperature: false };
    remembered.set(key, quirks);
  }
  return quirks;
}

/** Forgets what endpoints taught the engine. For tests. */
export function forgetEndpoints(): void {
  remembered.clear();
}

/** The rung (`json_schema`, `json_object` or `text`) remembered for an endpoint and model, if any request ran. */
export function rememberedFormat(baseUrl: string, model: string): string | undefined {
  return remembered.get(`${publicEndpoint(baseUrl)}|${model}`)?.rung;
}

/** What the engine needs to talk to the endpoint. */
interface Connection {
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature: number;
  timeoutMs: number;
}

class MissingSetting extends Error {}
class Rejected extends Error {
  constructor(
    readonly status: number,
    readonly detail: string,
  ) {
    super(detail);
  }
}
class HttpFailure extends Error {
  constructor(
    readonly status: number,
    readonly detail: string,
  ) {
    super(detail);
  }
}
class Cancelled extends Error {}
class TimeoutError extends Error {}

export interface OpenAiCompatibleEngineOptions {
  /** The `fetch` to call. Default: the global one. */
  fetch?: typeof fetch;
  /** Where the key comes from. Default: `AcadusConfig.resolveApiKey`. */
  keyProvider?: () => Promise<string | null | undefined> | string | null | undefined;
  /** The pause before a retry when the reply names none. Default 2000. */
  retryDelayMs?: number;
  /** A request timeout for jobs that set none, in place of the settings value. */
  defaultTimeoutMs?: number | null;
}

function describe(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause;
    if (cause instanceof Error && cause.message.trim() !== '') return cause.message;
    return error.message.trim() !== '' ? error.message : error.name;
  }
  return String(error);
}

function errorCode(error: unknown): string | undefined {
  const cause = error instanceof Error ? (error as { cause?: unknown }).cause : undefined;
  for (const candidate of [cause, error]) {
    const code = (candidate as { code?: unknown } | undefined)?.code;
    if (typeof code === 'string') return code;
  }
  return undefined;
}

function duration(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${Math.trunc(ms / 1000)} seconds`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The message of an API error: `{"error":{"message":...}}`, `{"error":"..."}`, `{"message":...}`, else the start of the body. */
export function errorMessage(body: string | null | undefined): string {
  const text = (body ?? '').trim();
  let message: string | undefined;
  try {
    const root: unknown = JSON.parse(text);
    if (isObject(root)) {
      const error = root['error'];
      if (isObject(error))
        message = typeof error['message'] === 'string' ? error['message'] : undefined;
      else if (typeof error === 'string') message = error;
      else message = typeof root['message'] === 'string' ? root['message'] : undefined;
    }
  } catch {
    message = undefined;
  }
  const shown = (message ?? text).slice(0, MESSAGE_LIMIT);
  return shown === '' ? 'no message' : shown;
}

function contentOf(content: unknown): string | null {
  if (content === null || content === undefined) return null;
  if (typeof content === 'string') return content;
  if (typeof content === 'number' || typeof content === 'boolean') return String(content);
  if (Array.isArray(content)) {
    const joined = content
      .map((part) => (isObject(part) && typeof part['text'] === 'string' ? part['text'] : ''))
      .join('');
    return joined === '' ? null : joined;
  }
  return null;
}

/** The schema without the keywords endpoints refuse to see at the top level. */
function cleanSchema(schema: JsonValue | undefined): JsonValue {
  if (!isObject(schema)) return {};
  return Object.fromEntries(Object.entries(schema).filter(([key]) => !META_KEYS.has(key)));
}

/** The URL for `fetch`: user info is removed, since `fetch` refuses a URL with credentials. */
function fetchUrl(baseUrl: string, suffix: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  const parsed = parseEndpoint(trimmed);
  const stripped =
    parsed?.userInfo !== null && parsed?.userInfo !== undefined
      ? trimmed.replace(/^([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^/?#@]*@/, '$1')
      : trimmed;
  return stripped + suffix;
}

function validBase(url: string): boolean {
  const parsed = parseEndpoint(url);
  return parsed !== null && (parsed.scheme === 'http' || parsed.scheme === 'https');
}

/**
 * Runs COMPLETION jobs against any endpoint that speaks the OpenAI chat-completions wire (OpenAI, OpenRouter,
 * a LiteLLM proxy, vLLM). Kotlin: `OpenAiCompatibleEngine`.
 *
 * Connection: the base URL, model, request timeout and temperature come from the AI HTTP settings
 * (`acadus.ai.http.*` in a `.acadus/acadus.conf` file, else the settings `acadus.ai.http.baseUrl` and
 * `acadus.ai.http.model`), and the key from `AcadusConfig.resolveApiKey`. A model chosen for the role wins
 * over the model setting.
 *
 * Structured output: a job with a JSON Schema asks for `response_format` `json_schema`. An endpoint that answers
 * 400 and names the format gets `json_object` next, and then plain text with the schema in the system prompt.
 * The agent service extracts and validates the JSON whatever the rung. The rung that worked is remembered per
 * endpoint and model until the window closes. Two other 400 replies are repaired the same way: `max_tokens` is
 * resent as `max_completion_tokens`, and a model that rejects `temperature` is asked without it.
 *
 * 429 and 5xx replies are retried twice, after the `Retry-After` seconds when the reply names them.
 *
 * Nothing that leaves this class (results, events, the job record) holds the key or more of the URL than its
 * scheme, host and port: see `EndpointScrub`.
 */
export class OpenAiCompatibleEngine implements AgentEngine {
  static readonly ID = 'openai-compatible';

  readonly id = OpenAiCompatibleEngine.ID;
  readonly capabilities: ReadonlySet<AgentCapability> = new Set<AgentCapability>([
    'completion',
    'structured_output',
  ]);

  /** Where the key comes from. Tests replace it. */
  keyProvider: () => Promise<string | null | undefined> | string | null | undefined;
  /** The pause before a retry when the reply names none. Tests shorten it. */
  retryDelayMs: number;
  /** A request timeout for jobs that set none, in place of the settings value. Tests shorten it. */
  defaultTimeoutMs: number | null;
  private readonly fetchImpl: typeof fetch | undefined;

  constructor(
    private readonly workspace: AcadusWorkspace,
    options: OpenAiCompatibleEngineOptions = {},
  ) {
    this.fetchImpl = options.fetch;
    this.keyProvider =
      options.keyProvider ?? (() => this.workspace.get(AcadusConfigKey).resolveApiKey());
    this.retryDelayMs = options.retryDelayMs ?? 2_000;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? null;
  }

  private doFetch(input: string, init: RequestInit): Promise<Response> {
    return (this.fetchImpl ?? globalThis.fetch)(input, init);
  }

  private async resolveBase(workspace: AcadusWorkspace): Promise<string> {
    const settings = workspace.platform.settings;
    return workspace
      .get(AcadusConfigKey)
      .resolveHttpBaseUrl(settings.get('acadus.ai.http.baseUrl'));
  }

  private async key(): Promise<string> {
    try {
      return ((await this.keyProvider()) ?? '').toString();
    } catch {
      return '';
    }
  }

  async check(_executable?: string | null, operation?: Operation): Promise<EngineStatus> {
    const base = await this.resolveBase(this.workspace);
    return this.checkConnection(base, await this.key(), operation);
  }

  /**
   * Whether the endpoint at `baseUrl` answers with `apiKey`: a GET of `/models`. Any 2xx answer counts, and so
   * does 404 or 405, since many gateways have no listing. Public so the settings command can check what was typed.
   */
  async checkConnection(
    baseUrl: string,
    apiKey: string,
    operation?: Operation,
  ): Promise<EngineStatus> {
    const unavailable = (reason: string): EngineStatus => ({
      available: false,
      reason,
      detail: reason,
    });
    if (!validBase(baseUrl)) {
      return unavailable(
        baseUrl.trim() === '' ? NO_ENDPOINT : 'the endpoint is not a valid http or https URL',
      );
    }
    const shown = publicEndpoint(baseUrl);
    if (apiKey.trim() === '') {
      return unavailable(
        `no API key is configured for ${shown} (set ACADUS_API_KEY or OPENAI_API_KEY, or run the Acadus command that sets the API key)`,
      );
    }
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CHECK_TIMEOUT_MS);
    const subscription = operation?.token.onCancellationRequested(() => controller.abort());
    try {
      const response = await this.doFetch(fetchUrl(baseUrl, '/models'), {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
      });
      await response.arrayBuffer().catch(() => undefined);
      const status = response.status;
      const version = `openai-compatible ${shown.slice(shown.indexOf('://') + 3)}`;
      if (status >= 200 && status <= 299) {
        return {
          available: true,
          version,
          detail: `${shown} answered and accepted the key`,
        };
      }
      if (status === 404 || status === 405) {
        return {
          available: true,
          version,
          detail: `${shown} answered (it has no model listing, so the key is untested)`,
        };
      }
      if (status === 401 || status === 403) {
        return unavailable(`${shown} rejected the API key (HTTP ${status})`);
      }
      return unavailable(`${shown} answered HTTP ${status}`);
    } catch (error) {
      const why = timedOut ? `gave no reply within ${duration(CHECK_TIMEOUT_MS)}` : describe(error);
      return unavailable(cleanText(`${shown} is not reachable: ${why}`, baseUrl, apiKey));
    } finally {
      clearTimeout(timer);
      subscription?.dispose();
    }
  }

  submit(
    job: AgentJob,
    resolvedModel: string | null,
    workspace?: AcadusWorkspace | null,
  ): CompletableAgentHandle {
    const handle = new CompletableAgentHandle(job.id ?? 'openai-job');
    if (job.kind !== 'completion') {
      handle.complete({
        status: 'failed',
        text: '',
        error: 'openai-compatible runs completion jobs only',
      });
      return handle;
    }
    const call = new Call(this, handle, job);
    handle.onCancel(() => call.cancel());
    void call.start(resolvedModel, workspace ?? this.workspace);
    return handle;
  }

  /** @internal Used by {@link Call}. */
  async connectionFor(
    job: AgentJob,
    resolvedModel: string | null,
    workspace: AcadusWorkspace,
  ): Promise<Connection> {
    const settings = workspace.platform.settings;
    const config = workspace.get(AcadusConfigKey);
    const baseUrl = (await this.resolveBase(workspace)).trim();
    if (!validBase(baseUrl)) throw new MissingSetting(baseUrl === '' ? NO_ENDPOINT : BAD_ENDPOINT);
    const model =
      job.model?.trim() ||
      resolvedModel?.trim() ||
      (await config.resolveHttpModel(settings.get('acadus.ai.http.model'))).trim();
    if (model === '') {
      throw new MissingSetting(
        `no model is configured for ${publicEndpoint(baseUrl)} (the Acadus setting acadus.ai.http.model)`,
      );
    }
    const key = await this.key();
    if (key.trim() === '') {
      throw new MissingSetting(
        `no API key is configured for ${publicEndpoint(baseUrl)} (set ACADUS_API_KEY or OPENAI_API_KEY, or run the Acadus command that sets the API key)`,
      );
    }
    let temperature: number;
    try {
      temperature = await config.aiTemperature();
    } catch {
      temperature = DEFAULT_TEMPERATURE;
    }
    let timeoutMs: number;
    if (job.limits?.timeoutMs !== undefined && job.limits.timeoutMs !== null) {
      timeoutMs = job.limits.timeoutMs + TIMEOUT_SLACK_MS;
    } else if (this.defaultTimeoutMs !== null) {
      timeoutMs = this.defaultTimeoutMs;
    } else {
      let seconds: number;
      try {
        seconds = await config.aiRequestTimeoutSeconds();
      } catch {
        seconds = DEFAULT_TIMEOUT_S;
      }
      timeoutMs = seconds * 1000;
    }
    return { baseUrl, model, apiKey: key, temperature, timeoutMs };
  }

  /** @internal */
  send(url: string, init: RequestInit): Promise<Response> {
    return this.doFetch(url, init);
  }
}

/** One job's request loop. */
class Call {
  private cancelled = false;
  private inflight: AbortController | null = null;
  private wake: (() => void) | null = null;

  constructor(
    private readonly engine: OpenAiCompatibleEngine,
    private readonly handle: CompletableAgentHandle,
    private readonly job: AgentJob,
  ) {}

  cancel(): void {
    this.cancelled = true;
    this.inflight?.abort();
    this.wake?.();
  }

  async start(resolvedModel: string | null, workspace: AcadusWorkspace): Promise<void> {
    let connection: Connection;
    try {
      connection = await this.engine.connectionFor(this.job, resolvedModel, workspace);
    } catch (error) {
      if (error instanceof MissingSetting) {
        this.handle.complete({
          status: 'failed',
          text: '',
          error: error.message,
          engineUnavailable: true,
        });
      } else {
        this.handle.complete({
          status: 'failed',
          text: '',
          error: `request failed: ${describe(error)}`,
        });
      }
      return;
    }
    try {
      this.handle.complete(await this.run(connection));
    } catch (error) {
      this.handle.complete({
        status: 'failed',
        text: '',
        error: cleanText(
          `request failed: ${describe(error)}`,
          connection.baseUrl,
          connection.apiKey,
        ),
      });
    }
  }

  private async run(connection: Connection): Promise<AgentResult> {
    const quirks = quirksFor(connection.baseUrl, connection.model);
    const shown = publicEndpoint(connection.baseUrl);
    const schemaText = this.job.output?.type === 'json-schema' ? this.job.output.schema : null;
    const schema = schemaText === null ? undefined : parseSchema(schemaText)?.value;
    let rung: Rung = schemaText === null ? 'text' : quirks.rung;
    let adjustments = 0;
    for (;;) {
      if (this.cancelled) return { status: 'cancelled', text: '' };
      const body = this.body(connection, quirks, rung, schema);
      let response: { response: Response; text: string };
      try {
        response = await this.post(connection, body, shown);
      } catch (error) {
        if (error instanceof Rejected) {
          if (adjustments++ >= MAX_ADJUSTMENTS) return this.failure(connection, error);
          const text = error.detail.toLowerCase();
          if (
            schemaText !== null &&
            rung !== 'text' &&
            FORMAT_STATUSES.has(error.status) &&
            FORMAT_WORDS.some((word) => text.includes(word))
          ) {
            rung = rung === 'json_schema' ? 'json_object' : 'text';
            quirks.rung = rung;
          } else if (quirks.tokenParam === 'max_tokens' && text.includes('max_completion_tokens')) {
            quirks.tokenParam = 'max_completion_tokens';
          } else if (!quirks.dropTemperature && text.includes('temperature')) {
            quirks.dropTemperature = true;
          } else {
            return this.failure(connection, error);
          }
          continue;
        }
        if (error instanceof Cancelled || this.cancelled) return { status: 'cancelled', text: '' };
        return this.unreachable(connection, error);
      }
      return this.read(connection, response.response, response.text);
    }
  }

  private body(
    connection: Connection,
    quirks: Quirks,
    rung: Rung,
    schema: JsonValue | undefined,
  ): Record<string, unknown> {
    const system =
      rung === 'json_schema'
        ? (this.job.systemPrompt ?? null)
        : SchemaPrompt.append(this.job.systemPrompt, this.job);
    const messages: { role: string; content: string }[] = [];
    if (system !== null && system !== undefined && system.trim() !== '') {
      messages.push({ role: 'system', content: system });
    }
    messages.push({ role: 'user', content: this.job.prompt });
    const body: Record<string, unknown> = { model: connection.model, messages };
    const maxTokens = this.job.limits?.maxOutputTokens;
    if (maxTokens !== undefined && maxTokens !== null) body[quirks.tokenParam] = maxTokens;
    if (!quirks.dropTemperature) body['temperature'] = connection.temperature;
    if (schema !== undefined) {
      if (rung === 'json_schema') {
        body['response_format'] = {
          type: 'json_schema',
          json_schema: { name: 'result', strict: false, schema: cleanSchema(schema) },
        };
      } else if (rung === 'json_object') {
        body['response_format'] = { type: 'json_object' };
      }
    }
    return body;
  }

  /** Sleeps unless the job is cancelled meanwhile. False when it was. */
  private pause(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.cancelled) return resolve(false);
      const timer = setTimeout(() => {
        this.wake = null;
        resolve(true);
      }, ms);
      this.wake = () => {
        clearTimeout(timer);
        this.wake = null;
        resolve(false);
      };
    });
  }

  private retryDelay(response: Response): number {
    const named = Number.parseInt((response.headers.get('Retry-After') ?? '').trim(), 10);
    if (Number.isFinite(named) && /^\s*\d+\s*$/.test(response.headers.get('Retry-After') ?? '')) {
      return Math.min(Math.max(named * 1000, 0), MAX_RETRY_AFTER_MS);
    }
    const base = this.engine.retryDelayMs;
    return base + Math.trunc((Math.random() * base) / 2);
  }

  /** One request with the retries for 429 and 5xx. Throws {@link Rejected} for a 4xx the caller may repair. */
  private async post(
    connection: Connection,
    body: Record<string, unknown>,
    shown: string,
  ): Promise<{ response: Response; text: string }> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${connection.apiKey}`,
    };
    if (connection.baseUrl.includes('openrouter.ai')) {
      headers['HTTP-Referer'] = 'https://github.com/jetbrains/acadus';
      headers['X-Title'] = 'Acadus';
    }
    const payload = JSON.stringify(body);
    const url = fetchUrl(connection.baseUrl, '/chat/completions');
    let attempt = 0;
    for (;;) {
      attempt += 1;
      if (this.cancelled) throw new Cancelled();
      const controller = new AbortController();
      this.inflight = controller;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, connection.timeoutMs);
      let response: Response;
      let text: string;
      try {
        response = await this.engine.send(url, {
          method: 'POST',
          headers,
          body: payload,
          signal: controller.signal,
        });
        text = await response.text();
      } catch (error) {
        if (this.cancelled) throw new Cancelled();
        if (timedOut)
          throw new TimeoutError(`${shown} gave no reply within ${duration(connection.timeoutMs)}`);
        throw error;
      } finally {
        clearTimeout(timer);
        this.inflight = null;
      }
      const status = response.status;
      if (status >= 200 && status <= 299) return { response, text };
      if ((status === 429 || (status >= 500 && status <= 599)) && attempt <= MAX_RETRIES) {
        if (!(await this.pause(this.retryDelay(response)))) throw new Cancelled();
        continue;
      }
      if (status >= 400 && status <= 499 && status !== 401 && status !== 403 && status !== 429) {
        throw new Rejected(status, errorMessage(text));
      }
      throw new HttpFailure(status, errorMessage(text));
    }
  }

  private read(connection: Connection, response: Response, bodyText: string): AgentResult {
    const shown = publicEndpoint(connection.baseUrl);
    const clean = (text: string): string => cleanText(text, connection.baseUrl, connection.apiKey);
    let root: unknown;
    try {
      root = JSON.parse(bodyText);
    } catch {
      root = undefined;
    }
    if (!isObject(root)) {
      return {
        status: 'failed',
        text: '',
        error: `${shown} answered with something that is not JSON`,
      };
    }
    const choices = root['choices'];
    const choice = Array.isArray(choices) ? (choices[0] as unknown) : undefined;
    if (!isObject(choice)) {
      return { status: 'failed', text: '', error: `${shown} answered without any choice` };
    }
    const message = isObject(choice['message']) ? choice['message'] : undefined;
    const text = contentOf(message?.['content']);
    const usage = this.usageOf(root, response);
    if (usage) this.emit({ type: 'usage', usage });
    if (text === null || text.trim() === '') {
      const refusal = typeof message?.['refusal'] === 'string' ? message['refusal'] : '';
      const why =
        refusal.trim() !== '' ? `the model declined: ${clean(refusal)}` : 'the reply was empty';
      return { status: 'failed', text: '', error: `${shown}: ${why}`, usage };
    }
    this.emit({ type: 'text', text });
    return { status: 'succeeded', text, usage };
  }

  private emit(event: AgentEvent): void {
    this.handle.emit(event);
  }

  private usageOf(root: Record<string, unknown>, response: Response): AgentUsage | null {
    const usage = isObject(root['usage']) ? root['usage'] : undefined;
    const costText = response.headers.get(COST_HEADER);
    const cost = costText !== null && costText.trim() !== '' ? Number(costText) : Number.NaN;
    const input = typeof usage?.['prompt_tokens'] === 'number' ? usage['prompt_tokens'] : null;
    const output =
      typeof usage?.['completion_tokens'] === 'number' ? usage['completion_tokens'] : null;
    const costUsd = Number.isFinite(cost) ? cost : null;
    if (input === null && output === null && costUsd === null) return null;
    return { inputTokens: input, outputTokens: output, costUsd, turns: 1 };
  }

  private failure(connection: Connection, error: Rejected | HttpFailure): AgentResult {
    const shown = publicEndpoint(connection.baseUrl);
    const clean = (text: string): string => cleanText(text, connection.baseUrl, connection.apiKey);
    if (error instanceof Rejected) {
      return {
        status: 'failed',
        text: '',
        error: `${shown} rejected the request (HTTP ${error.status}): ${clean(error.detail)}`,
      };
    }
    if (error.status === 401 || error.status === 403) {
      return {
        status: 'failed',
        text: '',
        engineUnavailable: true,
        error: `${shown} rejected the API key (HTTP ${error.status})`,
      };
    }
    if (error.status === 429) {
      return {
        status: 'failed',
        text: '',
        error: `${shown} is rate limiting requests (HTTP 429) and kept doing so after ${MAX_RETRIES} retries`,
      };
    }
    return {
      status: 'failed',
      text: '',
      error: `${shown} answered HTTP ${error.status}: ${clean(error.detail)}`,
    };
  }

  private unreachable(connection: Connection, error: unknown): AgentResult {
    const shown = publicEndpoint(connection.baseUrl);
    if (error instanceof TimeoutError) return { status: 'failed', text: '', error: error.message };
    if (error instanceof HttpFailure || error instanceof Rejected)
      return this.failure(connection, error);
    const code = errorCode(error);
    if (code !== undefined && UNREACHABLE_CODES.has(code)) {
      return {
        status: 'failed',
        text: '',
        engineUnavailable: true,
        error: `${shown} is not reachable (${code})`,
      };
    }
    return {
      status: 'failed',
      text: '',
      error: cleanText(
        `request to ${shown} failed: ${describe(error)}`,
        connection.baseUrl,
        connection.apiKey,
      ),
    };
  }
}
