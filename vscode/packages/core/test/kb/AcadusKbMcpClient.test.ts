import { describe, expect, it } from 'vitest';
import { NodeEnvironment, NodeProcessRunner } from '../../src';
import { AcadusKbMcpClient, AcadusKbMcpError } from '../../src/kb';
import { FakeAcadusKb } from '../../src/testing';
import { tempDir } from './support';

const process_ = new NodeProcessRunner(new NodeEnvironment());

async function open(
  timeoutMs?: number,
): Promise<{ client: AcadusKbMcpClient; fake: FakeAcadusKb }> {
  const fake = await FakeAcadusKb.create(await tempDir('kb-mcp-'));
  const client = await AcadusKbMcpClient.open({
    process: process_,
    argv: [fake.executable, '--kb', '/kb', '-q', 'serve', 'mcp'],
    ...(timeoutMs ? { timeoutMs } : {}),
  });
  return { client, fake };
}

describe('AcadusKbMcpClient', () => {
  it('starts a session and calls a tool', async () => {
    const { client } = await open();
    try {
      const result = await client.callTool('idea_suggest', { type: 'question', title: 'Why?' });
      expect(result).toEqual({
        status: 'success',
        tool: 'idea_suggest',
        arguments: { type: 'question', title: 'Why?' },
      });
      // Calls are matched to their answers by id.
      const [a, b] = await Promise.all([
        client.callTool('a', { n: 1 }),
        client.callTool('b', { n: 2 }),
      ]);
      expect(a['tool']).toBe('a');
      expect(b['tool']).toBe('b');
    } finally {
      await client.close();
    }
  });

  it('turns an error result into an error with the text of the tool', async () => {
    const { client } = await open();
    try {
      await expect(client.callTool('broken', {})).rejects.toThrow('the tool broke');
      await expect(client.callTool('refused', {})).rejects.toThrow('who is acting?');
      await expect(client.callTool('prose', {})).rejects.toThrow('text that is not JSON');
      await expect(client.callTool('protocol-error', {})).rejects.toThrow('bad params');
      await expect(client.callTool('broken', {})).rejects.toBeInstanceOf(AcadusKbMcpError);
      // The session is still usable after a failed call.
      expect((await client.callTool('fine', {}))['tool']).toBe('fine');
    } finally {
      await client.close();
    }
  });

  it('gives up on a call the server never answers', async () => {
    const { client } = await open();
    try {
      await expect(client.callTool('silent', {}, { timeoutMs: 300 })).rejects.toThrow(
        'did not answer tools/call in time',
      );
    } finally {
      await client.close();
    }
  });

  it('reports a server that does not start', async () => {
    await expect(
      AcadusKbMcpClient.open({
        process: process_,
        argv: [`${await tempDir('kb-mcp-')}/missing`, 'serve', 'mcp'],
      }),
    ).rejects.toThrow('acadus-kb serve mcp did not start');
  });

  it('reports a server that ends before it answers', async () => {
    await expect(
      AcadusKbMcpClient.open({
        process: process_,
        argv: [process.execPath, '-e', 'process.exit(1)'],
      }),
    ).rejects.toThrow('ended before it answered');
  });

  it('fails calls after the session was closed', async () => {
    const { client } = await open();
    await client.close();
    await expect(client.callTool('x', {})).rejects.toThrow('not open');
    await client.close();
  });
});
