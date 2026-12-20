import { describe, expect, it } from 'vitest';
import {
  CancellationTokenSource,
  InvalidToolArgumentsError,
  ToolError,
  UnknownToolError,
  validateArguments,
  TOOL_SPECS,
  type ToolHandlers,
} from '../../src';
import { createToolboxEnv } from './helpers';

function specOf(name: string) {
  const spec = TOOL_SPECS.find((s) => s.name === name);
  if (!spec) throw new Error(name);
  return spec;
}

describe('validateArguments', () => {
  it('fills defaults, drops nulls of optional parameters and the projectPath', () => {
    const { args, projectPath } = validateArguments(specOf('acadus_agent_jobs'), {
      role: null,
      projectPath: '/p',
    });
    expect(args).toEqual({ limit: 20 });
    expect(projectPath).toBe('/p');
  });

  it('keeps the Kotlin defaults of the other tools', () => {
    expect(validateArguments(specOf('acadus_read_run_log'), { runId: 'r' }).args).toEqual({
      runId: 'r',
      stream: 'stderr',
      maxChars: 20000,
    });
    expect(validateArguments(specOf('acadus_status'), {}).args).toEqual({ reindex: false });
    expect(validateArguments(specOf('acadus_initialize_project'), {}).args).toMatchObject({
      manuscriptRoot: 'paper',
      template: 'plain',
      appendRequirements: true,
    });
  });

  it('refuses a missing required argument, a wrong type and a wrong item type', () => {
    expect(() => validateArguments(specOf('acadus_explain_freshness'), {})).toThrow(
      InvalidToolArgumentsError,
    );
    expect(() => validateArguments(specOf('acadus_list_runs'), { limit: '5' })).toThrow(
      /limit must be an integer/,
    );
    expect(() => validateArguments(specOf('acadus_list_runs'), { limit: 2.5 })).toThrow(
      /must be an integer/,
    );
    expect(() => validateArguments(specOf('acadus_kb_add'), { items: ['a', 3] })).toThrow(
      /items\[1\]/,
    );
    expect(() =>
      validateArguments(specOf('acadus_overleaf_resolve_conflicts'), {
        resolutions: [{ path: 'a.tex' }],
      }),
    ).toThrow(/resolutions\[0\]\.action is required/);
    expect(() => validateArguments(specOf('acadus_regenerate'), { params: { a: 1 } })).toThrow(
      /params\.a must be a string/,
    );
  });

  it('accepts the object forms the schemas declare', () => {
    expect(
      validateArguments(specOf('acadus_register_producer'), {
        script: 'a.py',
        artifacts: [{ id: 'x', kind: 'value', path: 'out.json' }],
      }).args.artifacts,
    ).toHaveLength(1);
  });
});

describe('Toolbox', () => {
  const echo: ToolHandlers = {
    acadus_status: async (context) => ({ root: context.workspace.root }),
    acadus_list_producers: async () => {
      throw new ToolError(
        'This project is not an Acadus project yet (no .acadus/ directory). Call acadus_initialize_project first.',
      );
    },
    acadus_read_run_log: async () => 'plain text',
    acadus_regenerate: async (context) => {
      await context.confirm("Acadus: regenerate 'train'", 'An AI agent wants to rerun producer.');
      return { ran: true };
    },
    acadus_explain_freshness: async () => {
      throw new Error('boom');
    },
  };

  it('returns objects as JSON text and strings as they are', async () => {
    const t = createToolboxEnv({ handlers: echo });
    expect(await t.toolbox.call('acadus_status', {})).toEqual({
      text: '{"root":"/project"}',
      isError: false,
    });
    expect(await t.toolbox.call('acadus_read_run_log', { runId: 'r' })).toEqual({
      text: 'plain text',
      isError: false,
    });
  });

  it('reports a ToolError as an error result with its message, and another error as a failure', async () => {
    const t = createToolboxEnv({ handlers: echo });
    const refused = await t.toolbox.call('acadus_list_producers', {});
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('not an Acadus project yet');
    const bug = await t.toolbox.call('acadus_explain_freshness', { producerId: 'x' });
    expect(bug).toEqual({ text: 'Acadus failed: boom', isError: true });
  });

  it('answers a tool without a handler that it is not available yet, and rejects an unknown name', async () => {
    const t = createToolboxEnv({ handlers: {} });
    expect(await t.toolbox.call('acadus_status', {})).toEqual({
      text: 'acadus_status is not available in this build yet.',
      isError: true,
    });
    await expect(t.toolbox.call('acadus_nope', {})).rejects.toBeInstanceOf(UnknownToolError);
  });

  it('turns a projectPath that no open project contains into the resolver error', async () => {
    const t = createToolboxEnv({ handlers: echo });
    const outcome = await t.toolbox.call('acadus_status', { projectPath: '/elsewhere/x' });
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain("No open Acadus project contains '/elsewhere/x'");
  });

  it('asks before a confirming tool and runs it after Allow', async () => {
    const t = createToolboxEnv({ handlers: echo });
    t.platform.prompts.willConfirm(true);
    const outcome = await t.toolbox.call('acadus_regenerate', {});
    expect(outcome).toEqual({ text: '{"ran":true}', isError: false });
    const call = t.platform.prompts.calls[0]?.args as Record<string, unknown>;
    expect(call).toMatchObject({
      title: "Acadus: regenerate 'train'",
      message: 'An AI agent wants to rerun producer.',
      confirmLabel: 'Allow',
      cancelLabel: 'Deny',
    });
  });

  it('fails with "The user declined: ..." after Deny', async () => {
    const t = createToolboxEnv({ handlers: echo });
    t.platform.prompts.willConfirm(false);
    expect(await t.toolbox.call('acadus_regenerate', {})).toEqual({
      text: "The user declined: regenerate 'train'.",
      isError: true,
    });
  });

  it('asks nothing in brave mode, and a change applies to the next call', async () => {
    const t = createToolboxEnv({ handlers: echo });
    t.state.brave = true;
    expect((await t.toolbox.call('acadus_regenerate', {})).isError).toBe(false);
    expect(t.platform.prompts.calls).toHaveLength(0);
    t.state.brave = false;
    t.platform.prompts.willConfirm(false);
    expect((await t.toolbox.call('acadus_regenerate', {})).isError).toBe(true);
  });

  it('refuses to run when the client gave up while the confirmation was open', async () => {
    const t = createToolboxEnv({ handlers: echo });
    const controller = new AbortController();
    t.platform.prompts.willConfirm(() => {
      controller.abort();
      return true;
    });
    const outcome = await t.toolbox.call('acadus_regenerate', {}, { signal: controller.signal });
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('cancelled while the confirmation was open');
  });

  it('does not open the question when the client already gave up', async () => {
    const t = createToolboxEnv({ handlers: echo });
    const controller = new AbortController();
    controller.abort();
    const outcome = await t.toolbox.call('acadus_regenerate', {}, { signal: controller.signal });
    expect(outcome.isError).toBe(true);
    expect(t.platform.prompts.calls).toHaveLength(0);
  });

  it('treats a brave mode that throws as off', async () => {
    const t = createToolboxEnv({ handlers: echo });
    const toolbox = new (await import('../../src')).Toolbox({
      specs: TOOL_SPECS,
      handlers: echo,
      resolver: { list: () => t.workspaces, resolve: () => t.workspace },
      braveMode: () => {
        throw new Error('unreadable');
      },
    });
    t.platform.prompts.willConfirm(true);
    expect((await toolbox.call('acadus_regenerate', {})).isError).toBe(false);
    expect(t.platform.prompts.calls).toHaveLength(1);
  });

  it('task() cancels the work when the client aborts, and reports progress to the client', async () => {
    const seen: string[] = [];
    let cancelledInside = false;
    const handlers: ToolHandlers = {
      acadus_compile_manuscript: async (context) =>
        context.task('Acadus: compiling manuscript', async (operation) => {
          operation.progress.report({ message: 'step one' });
          await new Promise<void>((resolve) =>
            operation.token.onCancellationRequested(() => resolve()),
          );
          cancelledInside = operation.token.isCancellationRequested;
          return 'done';
        }),
    };
    const t = createToolboxEnv({ handlers });
    const controller = new AbortController();
    const pending = t.toolbox.call(
      'acadus_compile_manuscript',
      {},
      {
        signal: controller.signal,
        progress: (step) => seen.push(step.message ?? ''),
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    controller.abort();
    await pending;
    expect(cancelledInside).toBe(true);
    expect(seen).toContain('step one');
    expect(t.platform.prompts.progress[0]?.options.title).toBe('Acadus: compiling manuscript');
  });

  it('task() cancels the work when the user presses cancel in the progress display', async () => {
    let cancelled = false;
    const handlers: ToolHandlers = {
      acadus_compile_manuscript: (context) =>
        context.task('Acadus: compiling manuscript', async (operation) => {
          await new Promise<void>((resolve) => {
            operation.token.onCancellationRequested(() => resolve());
            setTimeout(() => t.platform.prompts.progress[0]?.cancel(), 1);
          });
          cancelled = operation.token.isCancellationRequested;
          return 'stopped';
        }),
    };
    const t = createToolboxEnv({ handlers });
    await t.toolbox.call('acadus_compile_manuscript', {});
    expect(cancelled).toBe(true);
  });
});

describe('CancellationTokenSource sanity', () => {
  it('is exported for the tests', () => {
    expect(new CancellationTokenSource().token.isCancellationRequested).toBe(false);
  });
});
