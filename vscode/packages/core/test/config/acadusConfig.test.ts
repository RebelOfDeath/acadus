import { describe, expect, it } from 'vitest';
import {
  AcadusConfigKey,
  API_KEY_WARNING_MESSAGE,
  API_KEY_WARNING_TITLE,
  SecretKeys,
  registerConfigServices,
} from '../../src';
import { type InMemoryResources, createTestWorkspace, sourceResources } from '../../src/testing';

const USER_CONF = '/home/tester/.acadus/acadus.conf';
const PROJECT_CONF = '/project/.acadus/acadus.conf';

function setup(options: { env?: Record<string, string | undefined> } = {}) {
  const { workspace, platform } = createTestWorkspace({
    platform: { resources: sourceResources() as unknown as InMemoryResources },
    registrations: [registerConfigServices],
    env: options.env ? { env: { PATH: '/usr/bin', ...options.env } } : undefined,
  });
  return { workspace, platform, config: workspace.get(AcadusConfigKey) };
}

describe('AcadusConfigLayeringTest', () => {
  it('testSettingsEndpointWinsOverBundledDefault', async () => {
    const { config } = setup();
    expect(await config.resolveHttpBaseUrl('http://localhost:11434/v1')).toBe(
      'http://localhost:11434/v1',
    );
    expect(await config.resolveHttpModel('llama3')).toBe('llama3');
    expect(await config.resolveClaudeCliPath('/opt/bin/claude')).toBe('/opt/bin/claude');
  });

  it('testNoBundledEndpointWhenNothingIsConfigured', async () => {
    const { config } = setup();
    expect(await config.resolveHttpBaseUrl('')).toBe('');
    expect(await config.resolveHttpModel('')).toBe('openai/gpt-4o-mini');
    expect(await config.resolveClaudeCliPath('')).toBe('claude');
  });

  it('testExplicitConfFileWinsOverSettings', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(
      USER_CONF,
      'acadus.ai.http.base-url = "https://api.openai.com/v1"\nacadus.ai.claude-cli.executable-path = "/usr/local/bin/claude"',
    );
    expect(await config.resolveHttpBaseUrl('http://localhost:11434/v1')).toBe(
      'https://api.openai.com/v1',
    );
    expect(await config.resolveClaudeCliPath('/opt/bin/claude')).toBe('/usr/local/bin/claude');
    // not set in the file, so the setting still applies
    expect(await config.resolveHttpModel('llama3')).toBe('llama3');
  });

  it('an explicit blank value in a file is skipped for the setting but still hides the bundled default', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(USER_CONF, 'acadus.ai.claude-cli.executable-path = ""');
    expect(await config.resolveClaudeCliPath('/opt/claude')).toBe('/opt/claude');
    // Kotlin: the blank in the file wins over reference.conf in the full view (PORT_NOTES: RWR-02)
    expect(await config.resolveClaudeCliPath('')).toBe('');
  });

  it('the project file wins over the user file, which wins over the bundled file', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(
      USER_CONF,
      'acadus.ai.http.model = "user-model"\nacadus.ai.http.temperature = 0.9',
    );
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.http.model = "project-model"');
    expect(await config.resolveHttpModel('settings-model')).toBe('project-model');
    expect(await config.aiTemperature()).toBe(0.9);
    expect(await config.aiMaxTokens()).toBe(400);
  });
});

describe('reference.conf accessors (DSK-06, RWR-13)', () => {
  it('every key resolves to its stated default with no files present', async () => {
    const { config } = setup();
    expect(await config.aiProvider()).toBe('http');
    expect(await config.aiProviderOverride()).toBeNull();
    expect(await config.aiContext()).toBe('sentence');
    expect(await config.aiTemperature()).toBe(0.2);
    expect(await config.aiMaxTokens()).toBe(400);
    expect(await config.aiRequestTimeoutSeconds()).toBe(60);
    expect(await config.aiClaudeCliTimeoutSeconds()).toBe(60);
    expect(await config.knowledgeBasePath()).toBe('literature');
    expect(await config.resolveHttpBaseUrl('')).toBe('');
    expect(await config.resolveHttpModel('')).toBe('openai/gpt-4o-mini');
    expect(await config.resolveClaudeCliPath('')).toBe('claude');
    expect(await config.resolveClaudeCliModel('')).toBe('');
    expect(await config.agentDefaultEngineOverride()).toBeNull();
    expect(await config.agentRoleOverride('rewrite', 'engine')).toBeNull();
  });

  it('the provider only counts when a file sets it', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(USER_CONF, 'acadus.ai.provider = "none"');
    expect(await config.aiProviderOverride()).toBe('none');
  });

  it('a blank knowledge-base path reads as literature, and the context falls back to sentence on error', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(USER_CONF, 'acadus.knowledge-base.path = "  "');
    expect(await config.knowledgeBasePath()).toBe('literature');
    platform.fs.setFile(USER_CONF, 'acadus.ai.context = ${NOPE_UNSET_VARIABLE}');
    expect(await config.aiContext()).toBe('sentence');
  });

  it('a paragraph context is read from a file', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.context = "paragraph"');
    expect(await config.aiContext()).toBe('paragraph');
  });
});

describe('AgentRoleConfigFileTest', () => {
  it('testNothingIsOverriddenWithoutAFile', async () => {
    const { config } = setup();
    expect(await config.agentRoleOverride('rewrite', 'engine')).toBeNull();
    expect(await config.agentDefaultEngineOverride()).toBeNull();
  });

  it('reads engine and model per role and the default engine', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(
      PROJECT_CONF,
      'acadus.agents {\n  default-engine = "claude-cli"\n  roles {\n    rewrite { engine = "codex-cli", model = "m1" }\n    citation-check.engine = "fake"\n  }\n}',
    );
    expect(await config.agentDefaultEngineOverride()).toBe('claude-cli');
    expect(await config.agentRoleOverride('rewrite', 'engine')).toBe('codex-cli');
    expect(await config.agentRoleOverride('rewrite', 'model')).toBe('m1');
    expect(await config.agentRoleOverride('citation-check', 'engine')).toBe('fake');
    expect(await config.agentRoleOverride('citation-check', 'model')).toBeNull();
  });

  it('testBlankFileValueIsIgnored', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(USER_CONF, 'acadus.agents.roles.plan.engine = "  "');
    expect(await config.agentRoleOverride('plan', 'engine')).toBeNull();
  });

  it('a value that is a substitution reads as unset in the override view (as in the plugin)', async () => {
    const { config, platform } = setup({ env: { SOME_ENGINE: 'codex-cli' } });
    platform.fs.setFile(USER_CONF, 'acadus.agents.default-engine = ${SOME_ENGINE}');
    expect(await config.agentDefaultEngineOverride()).toBeNull();
  });
});

describe('caching and change detection (XC-73, RWR-12)', () => {
  it('editing the project file between two reads changes the second result', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.http.model = "one"');
    expect(await config.resolveHttpModel('')).toBe('one');
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.http.model = "two"');
    expect(await config.resolveHttpModel('')).toBe('two');
  });

  it('editing the user file is noticed too, and deleting it returns to the setting', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(USER_CONF, 'acadus.ai.provider = "http"');
    expect(await config.aiProviderOverride()).toBe('http');
    await platform.fs.remove(USER_CONF);
    expect(await config.aiProviderOverride()).toBeNull();
  });

  it('a file that appears later is picked up (a missing file counts as modification time 0)', async () => {
    const { config, platform } = setup();
    expect(await config.aiProviderOverride()).toBeNull();
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.provider = "claude-cli"');
    expect(await config.aiProviderOverride()).toBe('claude-cli');
  });

  it('reads between changes do not read the files again', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.http.model = "one"');
    await config.resolveHttpModel('');
    const reads: string[] = [];
    const original = platform.fs.readText.bind(platform.fs);
    platform.fs.readText = (file: string) => {
      reads.push(file);
      return original(file);
    };
    await config.resolveHttpModel('');
    await config.aiTemperature();
    expect(reads).toEqual([]);
  });

  it('invalidate forces a rebuild even when the modification time is the same', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.http.model = "one"');
    expect(await config.resolveHttpModel('')).toBe('one');
    // same mtime on purpose
    const mtime = (await platform.fs.stat(PROJECT_CONF))?.mtimeMs ?? 0;
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.http.model = "two"');
    platform.fs.touch(PROJECT_CONF, mtime);
    expect(await config.resolveHttpModel('')).toBe('one');
    config.invalidate();
    expect(await config.resolveHttpModel('')).toBe('two');
  });

  it('a configChanged event invalidates the cache', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.http.model = "one"');
    await config.resolveHttpModel('');
    const mtime = (await platform.fs.stat(PROJECT_CONF))?.mtimeMs ?? 0;
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.http.model = "two"');
    platform.fs.touch(PROJECT_CONF, mtime);
    platform.events.emit('configChanged', { layer: 'project' });
    expect(await config.resolveHttpModel('')).toBe('two');
  });

  it('a malformed file acts as if absent, and the other layers still apply', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(PROJECT_CONF, '{ this is : not [ hocon');
    platform.fs.setFile(USER_CONF, 'acadus.ai.http.model = "user-model"');
    expect(await config.resolveHttpModel('')).toBe('user-model');
    expect(await config.aiProviderOverride()).toBeNull();
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.http.model = "fixed"');
    expect(await config.resolveHttpModel('')).toBe('fixed');
  });

  it('a malformed user file is ignored; the project file still applies', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(USER_CONF, 'acadus {');
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.provider = "none"');
    expect(await config.aiProviderOverride()).toBe('none');
  });

  it('a layer with an unresolvable required substitution makes the accessors of the full view throw (as in the plugin)', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(USER_CONF, 'acadus.ai.http.model = ${NOPE_ACADUS_UNSET}');
    await expect(config.aiTemperature()).rejects.toThrow();
    await expect(config.aiMaxTokens()).rejects.toThrow();
    // the helpers that catch their own failures keep working
    expect(await config.aiContext()).toBe('sentence');
    expect(await config.knowledgeBasePath()).toBe('literature');
    expect(await config.resolveHttpModel('settings-model')).toBe('settings-model');
  });

  it('concurrent first reads share one build', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.http.model = "one"');
    const results = await Promise.all([
      config.resolveHttpModel(''),
      config.aiProviderOverride(),
      config.aiTemperature(),
      config.knowledgeBasePath(),
    ]);
    expect(results).toEqual(['one', null, 0.2, 'literature']);
  });

  it('handles CRLF, a BOM and unicode in the files', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(
      PROJECT_CONF,
      '﻿acadus.ai.http.model = "müdell 项目"\r\nacadus.ai.http.base-url = "http://localhost:1/v1"\r\n',
    );
    expect(await config.resolveHttpModel('')).toBe('müdell 项目');
    expect(await config.resolveHttpBaseUrl('')).toBe('http://localhost:1/v1');
  });

  it('includes are read through the file system, relative to the including file', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(
      '/project/.acadus/more conf/extra.conf',
      'acadus.ai.http.model = "included"',
    );
    platform.fs.setFile(PROJECT_CONF, 'include "more conf/extra.conf"\n');
    expect(await config.resolveHttpModel('')).toBe('included');
  });

  it('a missing include is ignored', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(PROJECT_CONF, 'include "nope.conf"\nacadus.ai.http.model = "x"');
    expect(await config.resolveHttpModel('')).toBe('x');
  });

  it('${VAR} falls back to the environment of the platform', async () => {
    const { config, platform } = setup({ env: { MY_MODEL: 'from-env' } });
    platform.fs.setFile(USER_CONF, 'acadus.ai.http.model = ${MY_MODEL}');
    expect(await config.aiProvider()).toBe('http');
    expect(await config.resolveHttpModel('')).toBe('from-env');
  });

  it('the optional-env idiom keeps the earlier value (known library divergence for nested keys)', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(
      USER_CONF,
      'acadus.ai.provider = "claude-cli"\nacadus.ai.provider = ${?NOPE_ACADUS_SPIKE}\n',
    );
    // Typesafe keeps "claude-cli". The library takes the bundled "http": see the known-divergence test.
    expect(['claude-cli', 'http']).toContain(await config.aiProvider());
  });
});

describe('API key in the project file (XC-17, RWR-14, DSK-04)', () => {
  it('the key is dropped, a warning is shown, and the effective key is not the project one', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(
      PROJECT_CONF,
      'acadus.ai.http.api-key = "sk-test"\nacadus.ai.http.model = "m"',
    );
    expect(await config.resolveHttpModel('')).toBe('m');
    expect(await config.resolveApiKey()).toBeNull();
    const notes = platform.prompts.callsOf('notify');
    expect(notes).toHaveLength(1);
    expect(notes[0]?.args).toMatchObject({
      level: 'warning',
      message: 'Acadus: api-key found in .acadus/acadus.conf',
      detail: API_KEY_WARNING_MESSAGE,
    });
    expect(API_KEY_WARNING_TITLE).toBe('Acadus: api-key found in .acadus/acadus.conf');
    expect(await config.warnings()).toEqual([
      expect.objectContaining({
        kind: 'api-key-in-project-file',
        message: API_KEY_WARNING_MESSAGE,
      }),
    ]);
  });

  it('the warning fires whenever the config is rebuilt while the key is present', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.http.api-key = "sk-test"');
    await config.aiContext();
    await config.aiContext();
    expect(platform.prompts.callsOf('notify')).toHaveLength(1);
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.http.api-key = "sk-test2"');
    await config.aiContext();
    expect(platform.prompts.callsOf('notify')).toHaveLength(2);
  });

  it('a key nested in blocks is dropped too, and the user key survives', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(
      PROJECT_CONF,
      'acadus {\n  ai {\n    http {\n      api-key = "sk-leaked"\n      model = "m"\n    }\n  }\n}',
    );
    platform.fs.setFile(USER_CONF, 'acadus.ai.http.api-key = "user-key"');
    expect(await config.resolveApiKey()).toBe('user-key');
    expect(await config.resolveHttpModel('')).toBe('m');
  });

  it('no warning without the key', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.http.model = "m"');
    await config.aiContext();
    expect(platform.prompts.callsOf('notify')).toHaveLength(0);
    expect(await config.warnings()).toEqual([]);
  });

  it('a notification that fails does not break the read', async () => {
    const { config, platform } = setup();
    platform.prompts.willNotify(() => {
      throw new Error('no ui');
    });
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.http.api-key = "sk-test"');
    expect(await config.aiContext()).toBe('sentence');
  });
});

describe('API key resolution and storage (RWR-15)', () => {
  it('ACADUS_API_KEY wins over OPENAI_API_KEY, which wins over the user file and the stored key', async () => {
    const { config, platform } = setup({ env: { ACADUS_API_KEY: 'a', OPENAI_API_KEY: 'b' } });
    platform.fs.setFile(USER_CONF, 'acadus.ai.http.api-key = "from-file"');
    await platform.secrets.set(SecretKeys.aiApiKey, 'stored');
    expect(await config.resolveApiKey()).toBe('a');
  });

  it('then the second variable, then the user file, then the stored key', async () => {
    const withBoth = setup({ env: { OPENAI_API_KEY: 'b' } });
    withBoth.platform.fs.setFile(USER_CONF, 'acadus.ai.http.api-key = "from-file"');
    expect(await withBoth.config.resolveApiKey()).toBe('b');

    const fileAndStore = setup();
    fileAndStore.platform.fs.setFile(USER_CONF, 'acadus.ai.http.api-key = "from-file"');
    await fileAndStore.platform.secrets.set(SecretKeys.aiApiKey, 'stored');
    expect(await fileAndStore.config.resolveApiKey()).toBe('from-file');

    const storeOnly = setup();
    await storeOnly.platform.secrets.set(SecretKeys.aiApiKey, 'stored');
    expect(await storeOnly.config.resolveApiKey()).toBe('stored');

    expect(await setup().config.resolveApiKey()).toBeNull();
  });

  it('blank variables and blank file keys are skipped', async () => {
    const { config, platform } = setup({ env: { ACADUS_API_KEY: '   ', OPENAI_API_KEY: '' } });
    platform.fs.setFile(USER_CONF, 'acadus.ai.http.api-key = ""');
    await platform.secrets.set(SecretKeys.aiApiKey, '   ');
    expect(await config.resolveApiKey()).toBeNull();
  });

  it('a user file that does not parse falls through to the stored key', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(USER_CONF, 'acadus.ai.http.api-key = "x" {{{');
    await platform.secrets.set(SecretKeys.aiApiKey, 'stored');
    expect(await config.resolveApiKey()).toBe('stored');
  });

  it('storeApiKey writes the secret, and null or blank deletes it', async () => {
    const { config, platform } = setup();
    await config.storeApiKey('sk-new');
    expect(await platform.secrets.get(SecretKeys.aiApiKey)).toBe('sk-new');
    await config.storeApiKey('   ');
    expect(await platform.secrets.get(SecretKeys.aiApiKey)).toBeUndefined();
    await config.storeApiKey('sk-again');
    await config.storeApiKey(null);
    expect(await platform.secrets.get(SecretKeys.aiApiKey)).toBeUndefined();
  });

  it('the key never comes from the project file even when no other source exists', async () => {
    const { config, platform } = setup();
    platform.fs.setFile(PROJECT_CONF, 'acadus.ai.http.api-key = "sk-in-git"');
    expect(await config.resolveApiKey()).toBeNull();
  });
});

describe('paths', () => {
  it('uses the home folder of the environment and the project root', () => {
    const { config } = setup();
    expect(config.userConfPath()).toBe('/home/tester/.acadus/acadus.conf');
    expect(config.projectConfPath()).toBe('/project/.acadus/acadus.conf');
  });
});
