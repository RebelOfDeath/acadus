import type { ProcessRunner, RunningProcess } from '../contracts';
import {
  type JsonObject,
  asArray,
  asObject,
  contentOrNull,
  isObject,
  parseJsonObject,
} from './jsonAccess';

/** A failure of the MCP session or of a tool call. */
export class AcadusKbMcpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AcadusKbMcpError';
  }
}

export interface AcadusKbMcpOptions {
  process: ProcessRunner;
  /** The command that starts the server, for example `[exe, '--kb', root, 'serve', 'mcp']`. */
  argv: readonly string[];
  cwd?: string;
  env?: Readonly<Record<string, string>>;
  /** How long to wait for each answer. Default 60 s. */
  timeoutMs?: number;
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
  method: string;
}

/**
 * A minimal MCP client for `acadus-kb serve mcp` on stdio: initialize, then `tools/call`. Kotlin: the test
 * helper `AcadusKbMcpClient`, which the implementation flow's integration tests use. acadus-kb has a tool,
 * `idea_suggest` and `idea_edit`, for each proposal an agent may file; both only file proposals for a person
 * to decide. The implementation flow files its feedback through the CLI (`ImplementationKb.run` with
 * `ideation suggest` and `ideation propose-edit`), which needs no MCP session.
 */
export class AcadusKbMcpClient {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly timeoutMs: number;
  private ended = false;

  private constructor(
    private readonly child: RunningProcess,
    timeoutMs: number,
  ) {
    this.timeoutMs = timeoutMs;
  }

  /** Starts the server and completes the MCP handshake. */
  static async open(options: AcadusKbMcpOptions): Promise<AcadusKbMcpClient> {
    // The callbacks need the client, which needs the process: the client is created first and given its handle.
    const holder: { client?: AcadusKbMcpClient } = {};
    const child = options.process.spawn({
      argv: options.argv,
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      ...(options.env ? { env: options.env } : {}),
      keepStdinOpen: true,
      onStdoutLine: (line) => holder.client?.onLine(line),
    });
    const client = new AcadusKbMcpClient(child, options.timeoutMs ?? 60_000);
    holder.client = client;
    void child.result.then((result) => {
      client.ended = true;
      const why =
        result.startError !== undefined
          ? `did not start: ${result.startError.message}`
          : 'ended before it answered';
      client.failAll(new AcadusKbMcpError(`acadus-kb serve mcp ${why}`));
    });
    try {
      await client.request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'acadus', version: '1' },
      });
      client.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    } catch (error) {
      await client.close();
      throw error;
    }
    return client;
  }

  /** Calls `tool` and returns the JSON object in its text result; rejects on an error result. */
  async callTool(
    tool: string,
    args: JsonObject,
    options: { timeoutMs?: number } = {},
  ): Promise<JsonObject> {
    const result = asObject(
      await this.request('tools/call', { name: tool, arguments: args }, options.timeoutMs),
    );
    if (!result) throw new AcadusKbMcpError(`acadus-kb answered ${tool} with no result`);
    const first = asObject(asArray(result['content'])[0]);
    const text = contentOrNull(first?.['text']) ?? '';
    const parsed = parseJsonObject(text);
    const isError = result['isError'] === true;
    if (isError || (parsed !== undefined && contentOrNull(parsed['status']) === 'failure')) {
      const reason = parsed
        ? (contentOrNull(parsed['error']) ?? contentOrNull(parsed['reason']))
        : undefined;
      throw new AcadusKbMcpError(reason ?? (text.trim() !== '' ? text : `${tool} failed`));
    }
    if (!parsed)
      throw new AcadusKbMcpError(`acadus-kb answered ${tool} with text that is not JSON`);
    return parsed;
  }

  /** Closes standard input, waits briefly for the server to end, then ends it. */
  async close(): Promise<void> {
    this.child.closeStdin();
    const ended = await Promise.race([
      this.child.result.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2000).unref()),
    ]);
    if (!ended) {
      this.child.kill();
      await this.child.result;
    }
    this.failAll(new AcadusKbMcpError('The MCP session was closed.'));
  }

  private send(message: JsonObject): void {
    if (this.ended) throw new AcadusKbMcpError('The MCP session is not open.');
    this.child.write(`${JSON.stringify(message)}\n`);
  }

  private request(method: string, params: JsonObject, timeoutMs?: number): Promise<unknown> {
    if (this.ended) return Promise.reject(new AcadusKbMcpError('The MCP session is not open.'));
    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new AcadusKbMcpError(`acadus-kb serve mcp did not answer ${method} in time`));
      }, timeoutMs ?? this.timeoutMs);
      timer.unref();
      this.pending.set(id, { resolve, reject, timer, method });
      try {
        this.send({ jsonrpc: '2.0', id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new AcadusKbMcpError(String(error)));
      }
    });
  }

  private onLine(line: string): void {
    const message = parseJsonObject(line);
    if (!message) return;
    const id = typeof message['id'] === 'number' ? message['id'] : Number(message['id']);
    const entry = this.pending.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(id);
    const error = message['error'];
    if (isObject(error)) {
      entry.reject(
        new AcadusKbMcpError(contentOrNull(error['message']) ?? `${entry.method} failed`),
      );
    } else entry.resolve(message['result']);
  }

  private failAll(error: Error): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(error);
      this.pending.delete(id);
    }
  }
}
