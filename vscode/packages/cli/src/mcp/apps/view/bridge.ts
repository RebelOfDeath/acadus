/**
 * The view side of the MCP Apps bridge (JSON-RPC 2.0 over postMessage with the host), with only the messages
 * the cards use: `ui/initialize`, the tool input, result and cancellation notifications, host context
 * changes, size changes, `tools/call`, `ui/update-model-context`, `ping` and `ui/resource-teardown`.
 * The SDK's App class would add about 500 kB (zod and the protocol schemas) to each card for the same
 * messages, so the cards speak the protocol directly. The message shapes are the SDK's types.
 */
import type {
  McpUiHostCapabilities,
  McpUiHostContext,
  McpUiInitializeRequest,
  McpUiInitializeResult,
} from '@modelcontextprotocol/ext-apps';
import type { ToolResultLike } from '../logic';

/** The version of the MCP Apps specification the cards implement. */
export const PROTOCOL_VERSION = '2026-01-26';

export interface BridgeHandlers {
  onToolInput?(args: Record<string, unknown>): void;
  onToolResult?(result: ToolResultLike): void;
  onToolCancelled?(reason: string | undefined): void;
  onHostContext?(context: McpUiHostContext): void;
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

interface Message {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string };
}

export class Bridge {
  private nextId = 1;
  private readonly pending = new Map<number | string, Pending>();
  private capabilities: McpUiHostCapabilities = {};
  private context: McpUiHostContext = {};
  private readonly target: Window;
  /** Set once the host answered `ui/initialize`. */
  connected = false;

  constructor(
    private readonly appName: string,
    private readonly handlers: BridgeHandlers,
    target: Window = window.parent,
  ) {
    this.target = target;
    window.addEventListener('message', (event: MessageEvent<unknown>) => {
      if (event.source !== this.target) return;
      this.receive(event.data as Message);
    });
  }

  /** Initialize with the host. Resolves with the host context. */
  async connect(): Promise<McpUiHostContext> {
    const params: McpUiInitializeRequest['params'] = {
      appInfo: { name: this.appName, version: '1.0.0' },
      appCapabilities: { availableDisplayModes: ['inline'] },
      protocolVersion: PROTOCOL_VERSION,
    };
    const result = (await this.request('ui/initialize', params)) as McpUiInitializeResult;
    this.capabilities = result.hostCapabilities ?? {};
    this.context = result.hostContext ?? {};
    this.connected = true;
    this.notify('ui/notifications/initialized', {});
    this.watchSize();
    return this.context;
  }

  hostContext(): McpUiHostContext {
    return this.context;
  }

  /** Whether the host forwards tool calls from the card to the server. */
  canCallTools(): boolean {
    return this.capabilities.serverTools !== undefined;
  }

  async callTool(call: {
    name: string;
    arguments: Record<string, unknown>;
  }): Promise<ToolResultLike> {
    return (await this.request('tools/call', call)) as ToolResultLike;
  }

  /** Tell the model what happened in the card, when the host accepts it. Never fails. */
  async updateModelContext(text: string): Promise<void> {
    if (this.capabilities.updateModelContext === undefined) return;
    try {
      await this.request('ui/update-model-context', { content: [{ type: 'text', text }] });
    } catch {
      // The context is a courtesy to the model; the card works without it.
    }
  }

  private request(method: string, params: unknown): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.target.postMessage({ jsonrpc: '2.0', id, method, params }, '*');
    });
  }

  private notify(method: string, params: unknown): void {
    this.target.postMessage({ jsonrpc: '2.0', method, params }, '*');
  }

  private respond(id: number | string, result: unknown): void {
    this.target.postMessage({ jsonrpc: '2.0', id, result }, '*');
  }

  private receive(message: Message): void {
    if (message === null || typeof message !== 'object' || message.jsonrpc !== '2.0') return;
    if (message.method === undefined && message.id !== undefined) {
      const pending = this.pending.get(message.id);
      if (pending === undefined) return;
      this.pending.delete(message.id);
      if (message.error !== undefined) {
        pending.reject(new Error(message.error.message ?? 'The host refused the request.'));
      } else {
        pending.resolve(message.result);
      }
      return;
    }
    const params = (message.params ?? {}) as Record<string, unknown>;
    switch (message.method) {
      case 'ui/notifications/tool-input':
        this.handlers.onToolInput?.((params['arguments'] ?? {}) as Record<string, unknown>);
        return;
      case 'ui/notifications/tool-result':
        this.handlers.onToolResult?.(params);
        return;
      case 'ui/notifications/tool-cancelled':
        this.handlers.onToolCancelled?.(
          typeof params['reason'] === 'string' ? params['reason'] : undefined,
        );
        return;
      case 'ui/notifications/host-context-changed':
        this.context = { ...this.context, ...(params as McpUiHostContext) };
        this.handlers.onHostContext?.(this.context);
        return;
      case 'ui/resource-teardown':
      case 'ping':
        if (message.id !== undefined) this.respond(message.id, {});
        return;
      default:
        if (message.id !== undefined) {
          this.target.postMessage(
            {
              jsonrpc: '2.0',
              id: message.id,
              error: { code: -32601, message: `Method not found: ${message.method}` },
            },
            '*',
          );
        }
    }
  }

  /** Report the content's size to the host, as the SDK's App does with autoResize. */
  private watchSize(): void {
    let width = 0;
    let height = 0;
    let queued = false;
    const measure = (): void => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        const root = document.documentElement;
        const previous = root.style.height;
        root.style.height = 'max-content';
        const h = Math.ceil(root.getBoundingClientRect().height);
        root.style.height = previous;
        const w = Math.ceil(window.innerWidth);
        if (w === width && h === height) return;
        width = w;
        height = h;
        this.notify('ui/notifications/size-changed', { width: w, height: h });
      });
    };
    new ResizeObserver(measure).observe(document.body);
    measure();
  }
}

/** Apply the host's theme, style variables, fonts and safe area to the document. */
export function applyHostContext(context: McpUiHostContext): void {
  const root = document.documentElement;
  if (context.theme === 'light' || context.theme === 'dark') {
    root.dataset['theme'] = context.theme;
    root.style.colorScheme = context.theme;
  }
  const variables = context.styles?.variables ?? {};
  for (const [name, value] of Object.entries(variables)) {
    if (typeof value === 'string' && value !== '') root.style.setProperty(name, value);
  }
  const fonts = context.styles?.css?.fonts;
  if (typeof fonts === 'string' && fonts !== '' && !document.getElementById('host-fonts')) {
    const style = document.createElement('style');
    style.id = 'host-fonts';
    style.textContent = fonts;
    document.head.appendChild(style);
  }
  const inset = context.safeAreaInsets;
  if (inset !== undefined) {
    document.body.style.padding = `${inset.top}px ${inset.right}px ${inset.bottom}px ${inset.left}px`;
  }
  const dimensions = context.containerDimensions as { height?: number } | undefined;
  if (dimensions !== undefined && typeof dimensions.height === 'number') {
    root.classList.add('fixed-height');
  }
}
