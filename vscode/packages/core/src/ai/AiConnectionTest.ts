import { AcadusConfigKey } from '../config/AcadusConfig';
import type { AcadusWorkspace } from '../contracts';
import { NO_OPERATION, type Operation } from '../contracts/progress';
import { cleanText } from '../agents/openai/EndpointScrub';

/** What "Acadus: Test AI Connection" shows. Kotlin: `AcadusConfigurable.testConnection`. */
export interface AiConnectionResult {
  /** `OK: HTTP <code>` for a 2xx answer. */
  ok: boolean;
  /** `OK: HTTP 200`, `Error: HTTP 401`, `Error: <reason>`, or the request to fill in the missing pieces. */
  message: string;
  /** Something was not configured, so no request was sent. */
  missing: boolean;
}

export interface AiConnectionOptions {
  /** A key typed by the user. It wins over the resolved key. */
  apiKey?: string | null;
  fetch?: typeof fetch;
  /** Total time for the request in milliseconds. Default 25000 (the plugin: 10 s to connect, 15 s to read). */
  timeoutMs?: number;
}

const MISSING = 'Please fill in the base URL, model, and API key first.';

/**
 * Sends the one-token request the plugin's "Test connection" button sends: `POST <base>/chat/completions`
 * with `{"model":...,"messages":[{"role":"user","content":"ping"}],"max_tokens":1}`. The endpoint and model
 * resolve like a rewrite's (config file, then setting, then the bundled default); the key is the typed one,
 * else the resolved one. Messages never hold the key or more of the URL than scheme, host and port.
 */
export async function testAiConnection(
  workspace: AcadusWorkspace,
  options: AiConnectionOptions = {},
  operation: Operation = NO_OPERATION,
): Promise<AiConnectionResult> {
  const config = workspace.get(AcadusConfigKey);
  const settings = workspace.platform.settings;
  const baseUrl = (await config.resolveHttpBaseUrl(settings.get('acadus.ai.http.baseUrl'))).trim();
  const model = (await config.resolveHttpModel(settings.get('acadus.ai.http.model'))).trim();
  const typed = options.apiKey?.trim() ?? '';
  const apiKey = typed !== '' ? typed : ((await config.resolveApiKey()) ?? '');
  if (baseUrl === '' || model === '' || apiKey === '') {
    return { ok: false, message: MISSING, missing: true };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 25_000);
  const subscription = operation.token.onCancellationRequested(() => controller.abort());
  try {
    const url = new URL(`${baseUrl.replace(/\/+$/, '')}/chat/completions`);
    // fetch refuses credentials in the URL; the plugin's client ignored them
    url.username = '';
    url.password = '';
    const response = await (options.fetch ?? fetch)(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
      }),
      signal: controller.signal,
    });
    await response.body?.cancel().catch(() => undefined);
    return response.status >= 200 && response.status <= 299
      ? { ok: true, message: `OK: HTTP ${response.status}`, missing: false }
      : { ok: false, message: `Error: HTTP ${response.status}`, missing: false };
  } catch (error) {
    const reason = describe(error);
    return {
      ok: false,
      message: `Error: ${cleanText(reason, baseUrl, apiKey)}`,
      missing: false,
    };
  } finally {
    clearTimeout(timer);
    subscription.dispose();
  }
}

function describe(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause;
    const detail = cause instanceof Error && cause.message ? `: ${cause.message}` : '';
    return `${error.message}${detail}`;
  }
  return String(error);
}
