import { describe, expect, it } from 'vitest';
import type { AgentJob, McpServerConfig, PermissionProfile } from '../../../src';
import { CodexCliEngine } from '../../../src/agents/codexcli/CodexCliEngine';
import { createTestWorkspace } from '../../../src/testing';

/** The exact `codex exec` command line each kind of job gets, and the sandbox each profile maps to. */
const { workspace } = createTestWorkspace();
const engine = new CodexCliEngine(workspace);
const work = '/work/dir';

const base = [
  'codex',
  'exec',
  '--json',
  '--ephemeral',
  '--skip-git-repo-check',
  '--color',
  'never',
];

const agenticJob = (profile: PermissionProfile, overrides: Partial<AgentJob> = {}): AgentJob => ({
  role: 'implement',
  kind: 'agentic',
  prompt: 'BUILD',
  executable: 'codex',
  permissions: { profile, allowedTools: [], deniedTools: [] },
  workspace: work,
  ...overrides,
});

const overridesOf = (args: string[]): string[] =>
  args.flatMap((arg, i) => (args[i - 1] === '-c' ? [arg] : []));

describe('CodexCliArgvTest', () => {
  it('testEachProfileMapsToItsSandbox', () => {
    expect(CodexCliEngine.sandboxFor('read-only')).toBe('read-only');
    expect(CodexCliEngine.sandboxFor('edit-workspace')).toBe('workspace-write');
    expect(CodexCliEngine.sandboxFor('edit-and-run')).toBe('danger-full-access');
  });

  it('testReadOnlyAgenticJob', () => {
    expect(engine.commandFor(agenticJob('read-only'), null, work).argv).toEqual([
      ...base,
      '--sandbox',
      'read-only',
      '-C',
      '/work/dir',
      '-',
    ]);
  });

  it('testEditWorkspaceJobWithAModel', () => {
    const command = engine.commandFor(agenticJob('edit-workspace'), 'gpt-5.1-codex', work);
    expect(command.argv).toEqual([
      ...base,
      '--sandbox',
      'workspace-write',
      '-C',
      '/work/dir',
      '--model',
      'gpt-5.1-codex',
      '-',
    ]);
    expect(command.cwd).toBe('/work/dir');
  });

  it('testEditAndRunJobHasFullAccess', () => {
    expect(engine.commandFor(agenticJob('edit-and-run'), null, work).argv).toEqual([
      ...base,
      '--sandbox',
      'danger-full-access',
      '-C',
      '/work/dir',
      '-',
    ]);
  });

  it('testJobModelWinsOverTheResolvedModelAndBlankIsIgnored', () => {
    const withJobModel = engine.commandFor(
      agenticJob('read-only', { model: 'mine' }),
      'role-model',
      work,
    ).argv;
    expect(
      withJobModel.slice(withJobModel.indexOf('--model'), withJobModel.indexOf('--model') + 2),
    ).toEqual(['--model', 'mine']);
    expect(engine.commandFor(agenticJob('read-only'), '  ', work).argv).not.toContain('--model');
  });

  it('testCompletionJobsAreReadOnlyWithoutShellOrSearchWhateverTheProfile', () => {
    const job: AgentJob = {
      role: 'rewrite',
      kind: 'completion',
      prompt: 'P',
      executable: 'codex',
      permissions: { profile: 'edit-and-run', allowedTools: [], deniedTools: [] },
    };
    expect(engine.commandFor(job, null, work).argv).toEqual([
      ...base,
      '--sandbox',
      'read-only',
      '-C',
      '/work/dir',
      '-c',
      'features.shell_tool=false',
      '-c',
      'web_search="disabled"',
      '-',
    ]);
  });

  it('testMcpServersBecomeConfigOverrides', () => {
    const job = agenticJob('read-only', {
      mcp: [
        {
          type: 'stdio',
          name: 'kb',
          command: 'acadus-kb',
          args: ['mcp', '--root="x"'],
          env: { TOKEN: 'a"b' },
        },
        { type: 'http', name: 'ide', url: 'http://localhost:64342/stream' },
      ],
    });
    const args = engine.commandFor(job, null, work).argv;
    expect(overridesOf(args)).toEqual([
      'mcp_servers.kb.command="acadus-kb"',
      'mcp_servers.kb.args=["mcp", "--root=\\"x\\""]',
      'mcp_servers.kb.env={ TOKEN = "a\\"b" }',
      'mcp_servers.ide.url="http://localhost:64342/stream"',
    ]);
    expect(args[args.length - 1]).toBe('-');
  });

  it('turns an Authorization bearer header into bearer_token_env_var and leaves the token out of the command line', () => {
    const server: McpServerConfig = {
      type: 'http',
      name: 'acadus',
      url: 'http://127.0.0.1:5000/mcp',
      headers: { Authorization: 'Bearer ${ACADUS_MCP_TOKEN}' },
    };
    const job = agenticJob('edit-and-run', {
      mcp: [server],
      env: { ACADUS_MCP_TOKEN: 'secret-token-123' },
    });
    const args = engine.commandFor(job, null, work).argv;
    expect(overridesOf(args)).toEqual([
      'mcp_servers.acadus.url="http://127.0.0.1:5000/mcp"',
      'mcp_servers.acadus.bearer_token_env_var="ACADUS_MCP_TOKEN"',
    ]);
    expect(args.join(' ')).not.toContain('secret-token-123');
  });

  it('maps other headers to env_http_headers (references) and http_headers (literals)', () => {
    const overrides = CodexCliEngine.mcpOverrides({
      type: 'http',
      name: 'x',
      url: 'http://h/mcp',
      headers: { 'X-Key': '${KEY_VAR}', 'X-Static': 'one' },
    });
    expect(overridesOf(overrides)).toEqual([
      'mcp_servers.x.url="http://h/mcp"',
      'mcp_servers.x.env_http_headers={ X-Key = "KEY_VAR" }',
      'mcp_servers.x.http_headers={ X-Static = "one" }',
    ]);
  });

  it('quotes environment keys that are not bare TOML keys', () => {
    const overrides = CodexCliEngine.mcpOverrides({
      type: 'stdio',
      name: 'kb',
      command: 'c',
      args: [],
      env: { 'A.B': '1' },
    });
    expect(overridesOf(overrides)).toContain('mcp_servers.kb.env={ "A.B" = "1" }');
  });

  it('testThePromptHasTheSystemPromptFirstAndTheSchemaInstructionLast', () => {
    const plain: AgentJob = {
      role: 'rewrite',
      kind: 'completion',
      prompt: 'USER',
      systemPrompt: 'SYSTEM',
    };
    expect(engine.promptFor(plain)).toBe('SYSTEM\n\nUSER');
    expect(engine.promptFor({ ...plain, systemPrompt: null })).toBe('USER');
    expect(engine.promptFor({ ...plain, systemPrompt: '  ' })).toBe('USER');
    const schema: AgentJob = {
      ...plain,
      output: { type: 'json-schema', schema: '{"type":"object"}' },
    };
    expect(engine.promptFor(schema)).toBe(
      'SYSTEM\n\nUSER\n\nReply with one JSON value, and nothing else, that satisfies this JSON Schema:\n{"type":"object"}',
    );
  });

  it('testErrorTextUnwrapsAnApiErrorPassedOnAsJson', () => {
    expect(
      CodexCliEngine.errorText('{"error":{"code":"invalid_json_schema","message":"bad schema"}}'),
    ).toBe('invalid_json_schema: bad schema');
    expect(CodexCliEngine.errorText('plain failure')).toBe('plain failure');
    expect(CodexCliEngine.errorText(null)).toBe('');
    expect(CodexCliEngine.errorText('{"error":{"type":"server_error","message":"oops"}}')).toBe(
      'server_error: oops',
    );
    expect(CodexCliEngine.errorText('x'.repeat(600))).toHaveLength(500);
  });

  it('passes a path with spaces and unicode as one argument', () => {
    const dir = '/work/my dir ü 🧪';
    const command = engine.commandFor(agenticJob('read-only'), null, dir);
    expect(command.argv[command.argv.indexOf('-C') + 1]).toBe(dir);
  });
});
