import { describe, expect, it, vi } from 'vitest';
import {
  ACADUS_MCP_SERVER_NAME,
  ACADUS_MCP_TOKEN_ENV,
  ACADUS_MCP_TOOL_PREFIX,
  acadusMcpToolName,
  bearerTokenEnvVar,
  envReferences,
  expandEnvReferences,
} from '../../src/contracts';
import { McpEndpointImpl } from '../../src/runtime';

describe('MCP naming', () => {
  it('fixes the server name and the tool prefix', () => {
    expect(ACADUS_MCP_SERVER_NAME).toBe('acadus');
    expect(ACADUS_MCP_TOOL_PREFIX).toBe('mcp__acadus__');
    expect(acadusMcpToolName('acadus_status')).toBe('mcp__acadus__acadus_status');
  });
});

describe('environment references', () => {
  it('lists the variables a text refers to, in order, once each', () => {
    expect(envReferences('Bearer ${A} and ${B} and ${A}')).toEqual(['A', 'B']);
    expect(envReferences('no references, a $dollar and ${not closed')).toEqual([]);
    expect(envReferences('${1BAD} ${GOOD_1}')).toEqual(['GOOD_1']);
  });

  it('expands set variables and leaves unset ones visible', () => {
    expect(expandEnvReferences('Bearer ${TOKEN}', { TOKEN: 's3cret' })).toBe('Bearer s3cret');
    expect(expandEnvReferences('x ${MISSING} y', {})).toBe('x ${MISSING} y');
    expect(expandEnvReferences('${A}${A}', { A: 'ü' })).toBe('üü');
    expect(expandEnvReferences('${E}', { E: '' })).toBe('');
  });

  it('finds the variable of a bearer header, whatever the header name case', () => {
    expect(bearerTokenEnvVar({ Authorization: 'Bearer ${ACADUS_MCP_TOKEN}' })).toBe(
      'ACADUS_MCP_TOKEN',
    );
    expect(bearerTokenEnvVar({ authorization: ' Bearer ${X} ' })).toBe('X');
    expect(bearerTokenEnvVar({ Authorization: 'Bearer literal-token' })).toBeUndefined();
    expect(bearerTokenEnvVar({ Authorization: 'Basic ${X}' })).toBeUndefined();
    expect(bearerTokenEnvVar({ Authorization: 'Bearer ${A}${B}' })).toBeUndefined();
    expect(bearerTokenEnvVar({ 'X-Other': 'Bearer ${X}' })).toBeUndefined();
    expect(bearerTokenEnvVar(undefined)).toBeUndefined();
  });
});

describe('McpEndpointImpl', () => {
  it('has no endpoint, server entry or environment until the server runs', () => {
    const endpoint = new McpEndpointImpl();
    expect(endpoint.current()).toBeUndefined();
    expect(endpoint.serverConfig()).toBeUndefined();
    expect(endpoint.environment()).toEqual({});
  });

  it('builds the job entry with a token reference, never the token itself', () => {
    const endpoint = new McpEndpointImpl({ url: 'http://127.0.0.1:5000/mcp', token: 'tok-123' });
    const config = endpoint.serverConfig();
    expect(config).toEqual({
      type: 'http',
      name: 'acadus',
      url: 'http://127.0.0.1:5000/mcp',
      headers: { Authorization: 'Bearer ${ACADUS_MCP_TOKEN}' },
    });
    expect(JSON.stringify(config)).not.toContain('tok-123');
    expect(bearerTokenEnvVar(config?.headers)).toBe(ACADUS_MCP_TOKEN_ENV);
    expect(endpoint.environment()).toEqual({
      ACADUS_MCP_TOKEN: 'tok-123',
      ACADUS_MCP_URL: 'http://127.0.0.1:5000/mcp',
    });
  });

  it('fires only on a real change: a new port, a rotated token, the server stopping', () => {
    const endpoint = new McpEndpointImpl();
    const listener = vi.fn();
    endpoint.onDidChange(listener);
    endpoint.set({ url: 'http://127.0.0.1:1/mcp', token: 'a' });
    endpoint.set({ url: 'http://127.0.0.1:1/mcp', token: 'a' });
    endpoint.set({ url: 'http://127.0.0.1:1/mcp', token: 'b' });
    endpoint.set({ url: 'http://127.0.0.1:2/mcp', token: 'b' });
    endpoint.set(undefined);
    endpoint.set(undefined);
    expect(listener).toHaveBeenCalledTimes(4);
    expect(listener.mock.calls.at(-1)).toEqual([undefined]);
    expect(endpoint.current()).toBeUndefined();
  });
});
