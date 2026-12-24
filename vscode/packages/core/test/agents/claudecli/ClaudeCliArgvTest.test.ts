import { describe, expect, it } from 'vitest';
import type { AgentJob, AgentPermissions, PermissionProfile } from '../../../src';
import { ClaudeCliEngine } from '../../../src/agents/claudecli/ClaudeCliEngine';
import { createTestWorkspace } from '../../../src/testing';

/**
 * The exact command line each Claude Code caller built before the agent job layer existed, now produced
 * from the job the caller submits (port of ClaudeCliArgvTest). Enforced permission profiles added the
 * deliberate `--disallowedTools` flags to agentic jobs; completion jobs and `edit-and-run` jobs are unchanged.
 */
const { workspace } = createTestWorkspace();
const engine = new ClaudeCliEngine(workspace);

const argv = (job: AgentJob, model: string | null = null) => engine.commandFor(job, model).argv;
const after = (args: string[], flag: string) =>
  args.slice(args.indexOf(flag), args.indexOf(flag) + 2);

const rewriteJob = (overrides: Partial<AgentJob> = {}): AgentJob => ({
  role: 'rewrite',
  kind: 'completion',
  prompt: 'USER MESSAGE',
  systemPrompt: 'SYSTEM',
  executable: 'claude',
  ...overrides,
});

const permissions = (
  profile: PermissionProfile,
  extra: Partial<AgentPermissions> = {},
): AgentPermissions => ({ profile, allowedTools: [], deniedTools: [], ...extra });

describe('ClaudeCliArgvTest', () => {
  it('testRewriteCallerArgv', () => {
    const command = engine.commandFor(rewriteJob(), 'claude-sonnet-5');
    expect(command.argv).toEqual([
      'claude',
      '-p',
      'USER MESSAGE',
      '--output-format',
      'json',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--safe-mode',
      '--system-prompt',
      'SYSTEM',
      '--model',
      'claude-sonnet-5',
      '--tools',
      '',
      '--max-turns',
      '1',
    ]);
    expect(command.cwd).toBeUndefined();
  });

  it('testRewriteCallerArgvWithoutModel', () => {
    expect(argv(rewriteJob())).toEqual([
      'claude',
      '-p',
      'USER MESSAGE',
      '--output-format',
      'json',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--safe-mode',
      '--system-prompt',
      'SYSTEM',
      '--tools',
      '',
      '--max-turns',
      '1',
    ]);
    expect(argv(rewriteJob(), '  ')).toEqual(argv(rewriteJob(), null));
  });

  it('a completion job is bare with an API key, and passes its effort and schema', () => {
    const args = argv(
      rewriteJob({
        env: { ANTHROPIC_API_KEY: 'k' },
        effort: 'medium',
        output: { type: 'json-schema', schema: '{"type":"object"}' },
      }),
    );
    expect(args).toContain('--bare');
    expect(args).not.toContain('--safe-mode');
    expect(after(args, '--effort')).toEqual(['--effort', 'medium']);
    expect(after(args, '--json-schema')).toEqual(['--json-schema', '{"type":"object"}']);
    expect(after(args, '--max-turns')).toEqual(['--max-turns', '4']);
    expect(args.join(' ')).not.toContain('ANTHROPIC');
  });

  it('an agentic job keeps the setup of the person', () => {
    const args = argv({ role: 'implement', kind: 'agentic', prompt: 'p', executable: 'claude' });
    for (const flag of ['--bare', '--safe-mode', '--max-turns']) expect(args).not.toContain(flag);
  });

  it('testJobModelWinsOverTheResolvedModel', () => {
    expect(after(argv(rewriteJob({ model: 'opus' }), 'claude-sonnet-5'), '--model')).toEqual([
      '--model',
      'opus',
    ]);
  });

  it('testCompletionJobsGetNoToolsWhateverTheProfile', () => {
    const args = argv(rewriteJob({ permissions: permissions('edit-and-run') }));
    expect(after(args, '--tools')).toEqual(['--tools', '']);
    expect(args).not.toContain('--permission-mode');
  });

  it('testReadOnlyAgenticSkillsCallerArgv', () => {
    const job: AgentJob = {
      role: 'plan',
      kind: 'agentic',
      prompt: 'PROMPT',
      workspace: '/work/project',
      permissions: permissions('read-only'),
      needs: ['claude_code_skills'],
      executable: '/opt/bin/claude',
    };
    const command = engine.commandFor(job, null);
    expect(command.argv).toEqual([
      '/opt/bin/claude',
      '-p',
      'PROMPT',
      '--output-format',
      'json',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--disallowedTools',
      'Edit,Write,NotebookEdit,Bash',
    ]);
    expect(command.cwd).toBe('/work/project');
  });

  it('testTemplateMigrationCallerArgv', () => {
    const job: AgentJob = {
      role: 'template-migration',
      kind: 'agentic',
      prompt: 'MIGRATE',
      workspace: '/tmp/shadow',
      permissions: permissions('edit-workspace'),
      executable: 'claude',
    };
    const command = engine.commandFor(job, null);
    expect(command.argv).toEqual([
      'claude',
      '-p',
      'MIGRATE',
      '--output-format',
      'json',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--permission-mode',
      'bypassPermissions',
      '--disallowedTools',
      'Bash',
    ]);
    expect(command.cwd).toBe('/tmp/shadow');
  });

  it('testEditAndRunMapsToBypassPermissionsToo', () => {
    const job: AgentJob = {
      role: 'implement',
      kind: 'agentic',
      prompt: 'BUILD',
      executable: 'claude',
      permissions: permissions('edit-and-run'),
    };
    expect(after(argv(job), '--permission-mode')).toEqual([
      '--permission-mode',
      'bypassPermissions',
    ]);
  });

  it('testExplicitToolListsMcpAndLimits', () => {
    const job: AgentJob = {
      role: 'plan',
      kind: 'agentic',
      prompt: 'PLAN',
      executable: 'claude',
      permissions: permissions('read-only', {
        allowedTools: ['Read', 'Grep'],
        deniedTools: ['Bash(git push *)'],
      }),
      mcp: [
        { type: 'stdio', name: 'kb', command: 'acadus-kb', args: ['mcp'], env: {} },
        { type: 'http', name: 'ide', url: 'http://localhost:64342/stream' },
      ],
      limits: { maxTurns: 12, maxCostUsd: 2.5 },
    };
    expect(argv(job)).toEqual([
      'claude',
      '-p',
      'PLAN',
      '--output-format',
      'json',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--allowedTools',
      'Read,Grep',
      '--disallowedTools',
      'Edit,Write,NotebookEdit,Bash,Bash(git push *)',
      '--mcp-config',
      '{"mcpServers":{"kb":{"command":"acadus-kb","args":["mcp"]},"ide":{"type":"http","url":"http://localhost:64342/stream"}}}',
      '--max-turns',
      '12',
      '--max-budget-usd',
      '2.5',
    ]);
  });

  it('keeps ${NAME} references in HTTP headers and puts no token in the command line', () => {
    const job: AgentJob = {
      role: 'implement',
      kind: 'agentic',
      prompt: 'P',
      executable: 'claude',
      mcp: [
        {
          type: 'http',
          name: 'acadus',
          url: 'http://127.0.0.1:5000/mcp',
          headers: { Authorization: 'Bearer ${ACADUS_MCP_TOKEN}' },
        },
      ],
      env: { ACADUS_MCP_TOKEN: 'secret-token-123' },
    };
    const args = argv(job);
    const config = JSON.parse(args[args.indexOf('--mcp-config') + 1] as string) as {
      mcpServers: Record<string, unknown>;
    };
    expect(config.mcpServers['acadus']).toEqual({
      type: 'http',
      url: 'http://127.0.0.1:5000/mcp',
      headers: { Authorization: 'Bearer ${ACADUS_MCP_TOKEN}' },
    });
    expect(args.join(' ')).not.toContain('secret-token-123');
  });

  it('writes the env of a stdio MCP server only when it has one', () => {
    const json = ClaudeCliEngine.mcpConfigJson([
      { type: 'stdio', name: 'a', command: 'x', args: [], env: { K: 'v' } },
      { type: 'stdio', name: 'b', command: 'y', args: ['1'], env: {} },
    ]);
    expect(JSON.parse(json)).toEqual({
      mcpServers: {
        a: { command: 'x', args: [], env: { K: 'v' } },
        b: { command: 'y', args: ['1'] },
      },
    });
  });

  it('testHealthProbeShapeWithAFullAccessProfile', () => {
    const job: AgentJob = {
      role: 'health-check',
      kind: 'agentic',
      prompt: 'Reply with the single word OK and nothing else.',
      executable: 'claude',
      permissions: permissions('edit-and-run'),
    };
    expect(argv(job)).toEqual([
      'claude',
      '-p',
      'Reply with the single word OK and nothing else.',
      '--output-format',
      'json',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--permission-mode',
      'bypassPermissions',
    ]);
  });

  const profileJob = (
    profile: PermissionProfile,
    extra: Partial<AgentPermissions> = {},
  ): AgentJob => ({
    role: 'implement',
    kind: 'agentic',
    prompt: 'P',
    executable: 'claude',
    permissions: permissions(profile, extra),
  });
  const denied = (job: AgentJob): string | undefined => {
    const args = argv(job);
    const index = args.indexOf('--disallowedTools');
    return index >= 0 ? args[index + 1] : undefined;
  };

  it('testEachProfileDeniesItsTools', () => {
    expect(denied(profileJob('read-only'))).toBe('Edit,Write,NotebookEdit,Bash');
    expect(denied(profileJob('edit-workspace'))).toBe('Bash');
    expect(denied(profileJob('edit-and-run'))).toBeUndefined();
  });

  it('testAJobLiftsAProfileRuleByAllowingATool', () => {
    expect(denied(profileJob('read-only', { allowedTools: ['Read', 'Bash(git status)'] }))).toBe(
      'Edit,Write,NotebookEdit',
    );
    expect(
      denied(profileJob('edit-workspace', { allowedTools: ['Bash(latexmk *)'] })),
    ).toBeUndefined();
    expect(denied(profileJob('read-only', { allowedTools: ['Write'] }))).toBe(
      'Edit,NotebookEdit,Bash',
    );
  });

  it('testTheJobsOwnDeniedToolsAreKeptAndNotRepeated', () => {
    expect(denied(profileJob('edit-workspace', { deniedTools: ['Bash', 'WebFetch'] }))).toBe(
      'Bash,WebFetch',
    );
  });

  it('testDeniedToolsOfACompletionJobAreOnlyTheJobsOwn', () => {
    const job = rewriteJob({
      permissions: permissions('read-only', { deniedTools: ['WebFetch'] }),
    });
    expect(denied(job)).toBe('WebFetch');
    expect(denied(rewriteJob())).toBeUndefined();
  });

  it('passes a prompt with unicode, quotes and newlines as one argument', () => {
    const prompt = 'Größe "x" \'y\'\n项目 🧪 $HOME `ls`';
    const args = argv(rewriteJob({ prompt }));
    expect(args[2]).toBe(prompt);
  });

  it('uses the configured executable when the job names none', () => {
    const job = rewriteJob();
    delete job.executable;
    expect(argv(job)[0]).toBe('claude');
  });
});
