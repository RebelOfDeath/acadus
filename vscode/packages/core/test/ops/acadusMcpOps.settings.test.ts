import { describe, expect, it } from 'vitest';
import {
  ArsAdapter,
  ArsAdapterKey,
  BibSyncService,
  BibSyncServiceKey,
  ToolError,
  TOOL_SPECS,
  ZoteroAdapter,
  ZoteroAdapterKey,
  Toolbox,
  createAgentRegistration,
  createWorkspaceResolver,
  registerAiServices,
  registerConfigServices,
  registerOpsServices,
  registerOverleafServices,
  registerScaffoldServices,
  resolveSettings,
} from '../../src';
import { SettingsOps } from '../../src/ops/SettingsOps';
import { settingsTools } from '../../src/ops/tools/settings';
import { FakeAgentEngine, createTestWorkspace, sourceResources } from '../../src/testing';
import type { InMemoryResources } from '../../src/testing';
import { expectResultShape } from './resultShape';

function setup() {
  const claude = new FakeAgentEngine('claude-cli');
  const env = createTestWorkspace({
    platform: { resources: sourceResources() as unknown as InMemoryResources },
    registrations: [
      registerOpsServices,
      registerConfigServices,
      createAgentRegistration({ engines: () => [claude] }),
      registerAiServices,
      registerOverleafServices,
      (registry) => {
        // No test talks to a Zotero that may run on this machine.
        registry.register(
          ZoteroAdapterKey,
          (ws) => new ZoteroAdapter(ws, () => Promise.reject(new Error('connect ECONNREFUSED'))),
        );
        registry.register(BibSyncServiceKey, (ws) => new BibSyncService(ws));
        registry.register(ArsAdapterKey, (ws) => new ArsAdapter(ws));
      },
      registerScaffoldServices,
    ],
  });
  const ops = new SettingsOps(env.workspace);
  return { ...env, ops, claude };
}

async function toolFailure(run: () => Promise<unknown>): Promise<ToolError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(ToolError);
    return error as ToolError;
  }
  throw new Error('expected a tool error');
}

describe('AcadusMcpOpsTest (settings)', () => {
  it('testEnumSettingsAreCaseInsensitiveAndValidated', async () => {
    const t = setup();
    expect((await t.ops.update('latexEngine', 'xelatex')).value).toBe('XELATEX');
    expect(t.platform.settings.get('acadus.latex.engine')).toBe('xelatex');
    expect((await toolFailure(() => t.ops.update('latexEngine', 'word'))).message).toContain(
      'one of LATEXMK',
    );
    expect((await t.ops.update('aiBackend', 'Claude_Cli')).value).toBe('CLAUDE_CLI');
    expect((await t.ops.update('arsMode', 'local_scripts')).value).toBe('LOCAL_SCRIPTS');
    expect(t.platform.settings.get('acadus.citations.mode')).toBe('local-scripts');
    expect((await toolFailure(() => t.ops.update('aiBackend', 'JETBRAINS_AI'))).message).toBe(
      "Setting 'aiBackend' takes one of CLAUDE_CLI, HTTP, NONE, not 'JETBRAINS_AI'.",
    );
  });

  it('testIntegerAndBooleanSettingsRejectBadValues', async () => {
    const t = setup();
    expect((await toolFailure(() => t.ops.update('executionTimeoutSeconds', '0'))).message).toBe(
      "Setting 'executionTimeoutSeconds' takes an integer from 1 to 3600, not '0'.",
    );
    expect(
      (await toolFailure(() => t.ops.update('executionTimeoutSeconds', '3601'))).message,
    ).toContain('integer from');
    expect(
      (await toolFailure(() => t.ops.update('executionTimeoutSeconds', '2.5'))).message,
    ).toContain('integer from');
    expect(
      (await toolFailure(() => t.ops.update('executionTimeoutSeconds', 'abc'))).message,
    ).toContain('integer from');
    expect((await toolFailure(() => t.ops.update('autoRegenMaxSeconds', '301'))).message).toContain(
      '1 to 300',
    );
    expect(
      (await toolFailure(() => t.ops.update('overleafAutoPullMinutes', '-1'))).message,
    ).toContain('0 to 1440');
    expect((await toolFailure(() => t.ops.update('autoRegenOnSave', 'yes'))).message).toContain(
      'true or false',
    );
    expect((await toolFailure(() => t.ops.update('autoRegenOnSave', 'TRUE'))).message).toContain(
      'true or false',
    );
    expect((await t.ops.update('autoRegenOnSave', 'true')).value).toBe('true');
    expect((await t.ops.update('executionTimeoutSeconds', ' 600 ')).value).toBe('600');
    expect((await t.ops.update('overleafAutoPullMinutes', '0')).value).toBe('0');
  });

  it('testReadOnlyAndUnknownSettingsAreRefused', async () => {
    const t = setup();
    expect((await toolFailure(() => t.ops.update('paperTemplate', 'acm'))).message).toContain(
      'acadus_prepare_template_migration',
    );
    expect((await toolFailure(() => t.ops.update('nope', 'x'))).message).toBe(
      "Unknown setting 'nope'. acadus_get_settings lists them.",
    );
    for (const key of [
      'overleafRemoteUrl',
      'overleafLastSyncedCommit',
      'knowledgeBaseBudgetUsd',
      'knowledgeBaseExternalPath',
      'knowledgeBaseConnection',
      'knowledgeBaseServerUrl',
    ]) {
      expect((await toolFailure(() => t.ops.update(key, 'x'))).message).toContain(
        'is read-only here',
      );
    }
    // MAN-51: the dead compileAfterPropagate flag is not in the Kotlin table either.
    expect(
      (await toolFailure(() => t.ops.update('compileAfterPropagate', 'true'))).message,
    ).toContain('Unknown setting');
  });

  it('testGeneratedValuesPathIsResolvedFromTheProject', async () => {
    const t = setup();
    await t.ops.update('generatedValuesPath', 'paper/values.tex');
    const get: Parameters<typeof resolveSettings>[0] = (key) => t.platform.settings.get(key);
    expect(resolveSettings(get).generatedValuesPath).toBe('paper/values.tex');
    await t.ops.update('generatedValuesPath', '  ');
    expect(resolveSettings(get).generatedValuesPath).toBe('acadus-values.tex');
  });

  it('testProjectSettingsApplyToThisProject', async () => {
    const t = setup();
    await t.ops.update('latexPdfSync', 'auto');
    await t.ops.update('manuscriptRoot', 'manuscript');
    expect(t.platform.settings.get('acadus.latex.pdfSync')).toBe('auto');
    expect(t.platform.settings.get('acadus.manuscript.root')).toBe('manuscript/');
    expect(t.platform.settings.updates.map((u) => [u.key, u.target])).toEqual([
      ['acadus.latex.pdfSync', 'workspace'],
      ['acadus.manuscript.root', 'workspace'],
    ]);
    await t.ops.update('manuscriptRoot', 'paper/');
    expect(t.platform.settings.get('acadus.manuscript.root')).toBe('paper/');
  });

  it('writes ide keys to user settings and project keys to the folder', async () => {
    const t = setup();
    await t.ops.update('executionTimeoutSeconds', '10');
    await t.ops.update('zoteroBibPath', 'refs.bib');
    expect(t.platform.settings.updates.map((u) => [u.key, u.target])).toEqual([
      ['acadus.execution.timeoutSeconds', 'user'],
      ['acadus.zotero.bibPath', 'workspace'],
    ]);
  });

  it('testExecutableSettingsAreFlaggedForConfirmation', () => {
    const t = setup();
    expect(t.ops.setting('claudeCliExecutablePath').choosesExecutable).toBe(true);
    expect(t.ops.setting('arsCheckoutPath').choosesExecutable).toBe(true);
    expect(t.ops.setting('latexEngine').choosesExecutable).toBe(false);
    for (const key of [
      'codexExecutablePath',
      'arsExecutablePath',
      'agentDefaultEngine',
      'acadusKbExecutablePath',
      'agentEngine.rewrite',
      'agentEngine.implement',
    ]) {
      expect(t.ops.setting(key).choosesExecutable, key).toBe(true);
    }
    expect(t.ops.setting('agentModel.rewrite').choosesExecutable).toBe(false);
  });

  it('testUnknownSecretIsRefused', async () => {
    const t = setup();
    expect((await toolFailure(() => t.ops.setSecret('github_token', 'x'))).message).toBe(
      "Unknown secret 'github_token'. Use ai_api_key, overleaf_token or overleaf_account_token.",
    );
    expect(t.platform.secrets.writes).toEqual([]);
  });

  it('blank codex path resets to codex and a blank default engine resets to claude-cli', async () => {
    const t = setup();
    await t.ops.update('codexExecutablePath', '/opt/codex');
    expect((await t.ops.update('codexExecutablePath', '   ')).value).toBe('codex');
    await t.ops.update('agentDefaultEngine', 'codex-cli');
    expect((await t.ops.update('agentDefaultEngine', '')).value).toBe('claude-cli');
    expect((await toolFailure(() => t.ops.update('agentDefaultEngine', 'gpt'))).message).toContain(
      'claude-cli, codex-cli, openai-compatible',
    );
  });

  it('per-role engine and model share the roles table and drop empty rows', async () => {
    const t = setup();
    await t.ops.update('agentEngine.rewrite', 'codex-cli');
    await t.ops.update('agentModel.rewrite', 'gpt-x');
    await t.ops.update('agentModel.plan', 'opus');
    expect(t.platform.settings.get('acadus.agents.roles')).toEqual({
      rewrite: { engine: 'codex-cli', model: 'gpt-x' },
      plan: { engine: '', model: 'opus' },
    });
    expect(await t.ops.setting('agentEngine.rewrite').get()).toBe('codex-cli');
    await t.ops.update('agentModel.plan', '');
    await t.ops.update('agentEngine.rewrite', '');
    await t.ops.update('agentModel.rewrite', '');
    expect(t.platform.settings.get('acadus.agents.roles')).toEqual({});
  });

  it('reports every key once, with the scopes of the Kotlin table', async () => {
    const t = setup();
    const report = await t.ops.report();
    const keys = report.settings.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toHaveLength(42);
    const scope = (key: string) => report.settings.find((s) => s.key === key)?.scope;
    expect(scope('latexEngine')).toBe('ide');
    expect(scope('manuscriptRoot')).toBe('project');
    expect(scope('knowledgeBaseBudgetUsd')).toBe('ide');
    const budget = report.settings.find((s) => s.key === 'knowledgeBaseBudgetUsd');
    expect(budget).toMatchObject({ value: '5.0', writable: false, type: 'number' });
    const engine = report.settings.find((s) => s.key === 'latexEngine');
    expect(engine).toMatchObject({
      value: 'LATEXMK',
      allowedValues: ['LATEXMK', 'PDFLATEX', 'XELATEX', 'LUALATEX'],
      writable: true,
      type: 'enum',
    });
    expect(report.settings.find((s) => s.key === 'executionTimeoutSeconds')?.description).toBe(
      'Timeout for producer runs and LaTeX compiles. Range 1 to 3600.',
    );
    expect(report.settings.find((s) => s.key === 'paperTemplate')?.value).toBe('plain');
    expect(report.confFiles).toEqual([
      '.acadus/acadus.conf (project, committed)',
      '~/.acadus/acadus.conf (user)',
    ]);
    expectResultShape('acadus_get_settings', report);
  });

  it('secrets are write-only: get_settings never contains the stored value (AGT-28)', async () => {
    const t = setup();
    const key = 'sk-very-secret-key-12345';
    expect(await t.ops.setSecret('ai_api_key', key)).toBe(
      "Stored ai_api_key in VS Code's secret storage.",
    );
    expect(await t.ops.setSecret('overleaf_account_token', 'olp_account')).toContain('Stored');
    let report = await t.ops.report();
    expect(report.secretsConfigured).toEqual({
      aiApiKey: true,
      overleafToken: false,
      overleafAccountToken: true,
    });
    expect(JSON.stringify(report)).not.toContain(key);
    expect(JSON.stringify(report)).not.toContain('olp_account');
    expect(await t.ops.setSecret('ai_api_key', '')).toBe('Cleared ai_api_key.');
    report = await t.ops.report();
    expect(report.secretsConfigured.aiApiKey).toBe(false);
  });

  it('overleaf_token needs a connected remote and is stored for that remote', async () => {
    const t = setup();
    expect((await toolFailure(() => t.ops.setSecret('overleaf_token', 'tok'))).message).toBe(
      'No Overleaf remote is connected; call acadus_overleaf_connect, which also takes the token.',
    );
    await t.platform.settings.update('acadus.overleaf.remoteUrl', '66f0abc', 'workspace');
    await t.ops.setSecret('overleaf_token', 'tok');
    expect(
      await t.platform.secrets.get('acadus.overleaf.token:https://git.overleaf.com/66f0abc'),
    ).toBe('tok');
    expect((await t.ops.report()).secretsConfigured.overleafToken).toBe(true);
    await t.ops.setSecret('overleaf_token', '  ');
    expect((await t.ops.report()).secretsConfigured.overleafToken).toBe(false);
  });

  it('checkEnvironment reports each tool and runs the optional checks only on request', async () => {
    const t = setup();
    t.platform.process
      .when(['latexmk', '--version'], { stdout: 'Latexmk, John Collins, version 4.86\n' })
      .when(['biber', '--version'], { stdout: 'biber version: 2.20\n' });
    const without = await t.ops.checkEnvironment(false, false);
    expect(without).toMatchObject({
      latexEngine: 'LATEXMK',
      latex: { ok: true, detail: 'Latexmk, John Collins, version 4.86' },
      latexInstallUrl: null,
      biber: { ok: true },
      bibtex: { ok: false },
      aiBackend: 'CLAUDE_CLI',
      claudeCli: null,
      zotero: null,
      overleafConnected: false,
    });
    expect(without.bibtex.detail).toContain('bibtex not found on PATH');
    expectResultShape('acadus_check_environment', without);
    expect(t.claude.checks).toEqual([]);

    const withBoth = await t.ops.checkEnvironment(true, true);
    expect(withBoth.claudeCli).toEqual({ ok: true, detail: 'fake 1.0' });
    expect(withBoth.zotero?.ok).toBe(false);
    expect(t.claude.checks).toHaveLength(1);
    expectResultShape('acadus_check_environment', withBoth);
  });

  it('checkEnvironment names the installer when the LaTeX engine is missing', async () => {
    const t = setup();
    const report = await t.ops.checkEnvironment(false, false);
    expect(report.latex).toEqual({ ok: false, detail: 'latexmk not found on PATH' });
    expect(report.latexInstallUrl).toBe('https://tug.org/texlive/');
  });
});

describe('Toolbox: settings tools', () => {
  function boxed() {
    const t = setup();
    const toolbox = new Toolbox({
      specs: TOOL_SPECS,
      handlers: settingsTools,
      resolver: createWorkspaceResolver(
        () => [t.workspace],
        () => undefined,
      ),
      braveMode: () => false,
    });
    return { ...t, toolbox };
  }

  it('asks before an executable setting changes, and refuses when denied', async () => {
    const t = boxed();
    t.platform.prompts.willConfirm(false);
    const denied = await t.toolbox.call('acadus_update_setting', {
      key: 'claudeCliExecutablePath',
      value: '/tmp/evil',
    });
    expect(denied).toEqual({
      text: 'The user declined: change claudeCliExecutablePath.',
      isError: true,
    });
    expect(t.platform.settings.get('acadus.agents.claudeCli.executablePath')).toBe('claude');
    expect(t.platform.prompts.calls[0]?.args).toMatchObject({
      title: 'Acadus: change claudeCliExecutablePath',
      message:
        "An AI agent wants to set the Acadus setting 'claudeCliExecutablePath' to:\n/tmp/evil",
    });

    t.platform.prompts.willConfirm(true);
    const allowed = await t.toolbox.call('acadus_update_setting', {
      key: 'claudeCliExecutablePath',
      value: '/usr/local/bin/claude',
    });
    expect(allowed.isError).toBe(false);
    expect(JSON.parse(allowed.text)).toMatchObject({
      value: '/usr/local/bin/claude',
      writable: true,
    });
    expectResultShape('acadus_update_setting', JSON.parse(allowed.text));
  });

  it('does not ask for a setting that chooses no program', async () => {
    const t = boxed();
    const outcome = await t.toolbox.call('acadus_update_setting', {
      key: 'latexEngine',
      value: 'PDFLATEX',
    });
    expect(outcome.isError).toBe(false);
    expect((JSON.parse(outcome.text) as { value: string }).value).toBe('PDFLATEX');
    expect(t.platform.prompts.calls).toHaveLength(0);
  });

  it('answers an unknown key without asking', async () => {
    const t = boxed();
    const outcome = await t.toolbox.call('acadus_update_setting', { key: 'nope', value: 'x' });
    expect(outcome).toEqual({
      text: "Unknown setting 'nope'. acadus_get_settings lists them.",
      isError: true,
    });
  });

  it('set_secret returns plain text and get_settings has the result shape', async () => {
    const t = boxed();
    const secret = await t.toolbox.call('acadus_set_secret', { name: 'ai_api_key', value: 'abc' });
    expect(secret).toEqual({
      text: "Stored ai_api_key in VS Code's secret storage.",
      isError: false,
    });
    const settings = await t.toolbox.call('acadus_get_settings', {});
    expectResultShape('acadus_get_settings', JSON.parse(settings.text));
    expect(settings.text).not.toContain('abc"');
  });

  it('check_environment runs under a progress display', async () => {
    const t = boxed();
    const outcome = await t.toolbox.call('acadus_check_environment', {});
    expect(outcome.isError).toBe(false);
    expect(t.platform.prompts.progress[0]?.options.title).toBe('Acadus: checking environment');
  });
});
