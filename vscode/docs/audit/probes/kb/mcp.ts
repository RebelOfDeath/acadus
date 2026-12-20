// Probe: the acadus_kb_* tools over MCP against the running extension, real acadus-kb on a temp iris copy.
import * as vscode from 'vscode';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const out = (...a: unknown[]) => console.log('PROBE', ...a);

export async function run(): Promise<void> {
  const ext = vscode.extensions.getExtension('JetBrains-Research.acadus')!;
  await ext.activate();
  const shell = (ext.exports as any).shell;
  await shell.workspaces.ready;
  for (let i = 0; i < 100 && !shell.platform.mcp.current(); i++) await new Promise((r) => setTimeout(r, 200));
  const ep = shell.platform.mcp.current();
  const client = new Client({ name: 'audit', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(ep.url), { requestInit: { headers: { Authorization: `Bearer ${ep.token}` } } }));
  const tools = (await client.listTools()).tools.map((t) => t.name).filter((n) => n.startsWith('acadus_kb'));
  out('kb tools', JSON.stringify(tools));
  const text = (r: any) => r.content[0].text as string;
  const status = await client.callTool({ name: 'acadus_kb_status', arguments: {} });
  out('status', text(status).slice(0, 900));
  const plan = await client.callTool({ name: 'acadus_kb_plan_sync', arguments: {} });
  out('plan_sync', text(plan).slice(0, 500));
  const contribute = await client.callTool({ name: 'acadus_kb_pull', arguments: {} });
  out('pull (no subs, confirms?)', contribute.isError, text(contribute).slice(0, 300));
  await client.close();
}
