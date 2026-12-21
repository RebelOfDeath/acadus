/**
 * A tiny MCP Apps host for the card screenshots (scripts/card-screenshots.mjs). It renders a card's HTML in
 * a sandboxed iframe under the specification's default CSP and talks to it through the SDK's AppBridge, so
 * the cards' own bridge is checked against the reference host implementation. Tool calls from the card
 * get canned results from `window.scenario`.
 */
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';

interface Scenario {
  html: string;
  theme: 'light' | 'dark';
  toolInput: Record<string, unknown>;
  toolResult: unknown;
  /** Results of the card's tool calls, by tool name, used in order (the last one repeats). */
  responses: Record<string, unknown[]>;
}

declare global {
  interface Window {
    scenario: Scenario;
    calls: { name: string; arguments: unknown }[];
    modelContext: unknown[];
    hostReady: Promise<void>;
  }
}

const CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'self'";

function text(value: unknown): { content: { type: 'text'; text: string }[] } {
  return { content: [{ type: 'text', text: JSON.stringify(value) }] };
}

window.calls = [];
window.modelContext = [];
window.hostReady = (async () => {
  const scenario = window.scenario;
  document.documentElement.dataset['theme'] = scenario.theme;
  const frame = document.createElement('iframe');
  frame.title = 'Acadus card';
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.srcdoc = scenario.html.replace(
    '<head>',
    `<head><meta http-equiv="Content-Security-Policy" content="${CSP}">`,
  );
  document.getElementById('slot')!.appendChild(frame);
  await new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));

  const bridge = new AppBridge(
    null,
    { name: 'card-test-host', version: '1.0.0' },
    { serverTools: {}, updateModelContext: { text: {} } },
    { hostContext: { theme: scenario.theme, displayMode: 'inline', platform: 'desktop' } },
  );
  const used: Record<string, number> = {};
  bridge.oncalltool = async (params) => {
    window.calls.push({ name: params.name, arguments: params.arguments });
    const list = scenario.responses[params.name] ?? [];
    const index = Math.min(used[params.name] ?? 0, list.length - 1);
    used[params.name] = (used[params.name] ?? 0) + 1;
    if (index < 0)
      return {
        content: [{ type: 'text', text: `No canned result for ${params.name}` }],
        isError: true,
      };
    return text(list[index]);
  };
  bridge.onupdatemodelcontext = async (params) => {
    window.modelContext.push(params);
    return {};
  };
  bridge.onsizechange = ({ height }) => {
    if (height !== undefined) frame.style.height = `${height}px`;
  };
  const initialized = new Promise<void>((resolve) => {
    bridge.oninitialized = () => resolve();
  });
  await bridge.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!));
  await initialized;
  await bridge.sendToolInput({ arguments: scenario.toolInput });
  await bridge.sendToolResult(text(scenario.toolResult));
})();
