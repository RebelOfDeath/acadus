import { describe, expect, it } from 'vitest';
import type { SettingsTarget } from '@acadus/core';
import {
  ConfiguredSettings,
  type ConfigurationAccess,
  type ConfigurationLayers,
} from '../../../src/platform/ConfiguredSettings';

/** A fake of the editor's configuration with the layers of `inspect`. */
class FakeConfiguration implements ConfigurationAccess {
  readonly layers = new Map<string, ConfigurationLayers>();
  readonly writes: { key: string; value: unknown; target: SettingsTarget }[] = [];
  private listeners: ((affects: (key: string) => boolean) => void)[] = [];

  inspect(key: string): ConfigurationLayers | undefined {
    return this.layers.get(key);
  }

  update(key: string, value: unknown, target: SettingsTarget): PromiseLike<void> {
    this.writes.push({ key, value, target });
    return Promise.resolve();
  }

  onDidChange(listener: (affects: (key: string) => boolean) => void) {
    this.listeners.push(listener);
    return {
      dispose: () => {
        this.listeners = this.listeners.filter((l) => l !== listener);
      },
    };
  }

  change(...keys: string[]): void {
    for (const listener of this.listeners) listener((key) => keys.includes(key));
  }

  get listenerCount(): number {
    return this.listeners.length;
  }
}

function create() {
  const configuration = new FakeConfiguration();
  const changed: (readonly string[])[] = [];
  const settings = new ConfiguredSettings(configuration, (keys) => changed.push(keys));
  return { configuration, settings, changed };
}

describe('ConfiguredSettings', () => {
  it('reads the default when nothing is set', () => {
    const { settings } = create();
    expect(settings.get('acadus.latex.engine')).toBe('latexmk');
    expect(settings.get('acadus.execution.timeoutSeconds')).toBe(300);
    expect(settings.inspect('acadus.latex.engine')).toEqual({
      default: 'latexmk',
      user: undefined,
      workspace: undefined,
      effective: 'latexmk',
    });
  });

  it('layers folder over workspace over user over default', () => {
    const { configuration, settings } = create();
    configuration.layers.set('acadus.latex.pdfSync', { globalValue: 'off' });
    expect(settings.get('acadus.latex.pdfSync')).toBe('off');
    configuration.layers.set('acadus.latex.pdfSync', {
      globalValue: 'off',
      workspaceValue: 'auto',
    });
    expect(settings.get('acadus.latex.pdfSync')).toBe('auto');
    configuration.layers.set('acadus.latex.pdfSync', {
      globalValue: 'off',
      workspaceValue: 'auto',
      workspaceFolderValue: 'notify',
    });
    const inspected = settings.inspect('acadus.latex.pdfSync');
    expect(inspected.effective).toBe('notify');
    expect(inspected.user).toBe('off');
    expect(inspected.workspace).toBe('notify');
  });

  it('ignores a workspace value for application scope keys, as the editor does', () => {
    const { configuration, settings } = create();
    configuration.layers.set('acadus.execution.timeoutSeconds', {
      globalValue: 60,
      workspaceFolderValue: 1,
    });
    expect(settings.get('acadus.execution.timeoutSeconds')).toBe(60);
    expect(settings.inspect('acadus.execution.timeoutSeconds').workspace).toBeUndefined();
  });

  it('reads an invalid value from settings JSON as the default, per layer', () => {
    const { configuration, settings } = create();
    configuration.layers.set('acadus.latex.pdfSync', {
      globalValue: 'off',
      workspaceFolderValue: 'sometimes',
    });
    expect(settings.get('acadus.latex.pdfSync')).toBe('off');
    configuration.layers.set('acadus.execution.timeoutSeconds', { globalValue: '300' });
    expect(settings.get('acadus.execution.timeoutSeconds')).toBe(300);
    configuration.layers.set('acadus.execution.timeoutSeconds', { globalValue: 99999 });
    expect(settings.get('acadus.execution.timeoutSeconds')).toBe(300);
    configuration.layers.set('acadus.agents.roles', { globalValue: { nonsense: {} } });
    expect(settings.get('acadus.agents.roles')).toEqual({});
  });

  it('writes valid values to the requested target with the full key', async () => {
    const { configuration, settings } = create();
    await settings.update('acadus.latex.pdfSync', 'auto', 'workspace');
    await settings.update('acadus.execution.timeoutSeconds', 120, 'user');
    await settings.update('acadus.latex.pdfSync', undefined, 'workspace');
    expect(configuration.writes).toEqual([
      { key: 'acadus.latex.pdfSync', value: 'auto', target: 'workspace' },
      { key: 'acadus.execution.timeoutSeconds', value: 120, target: 'user' },
      { key: 'acadus.latex.pdfSync', value: undefined, target: 'workspace' },
    ]);
  });

  it('rejects a workspace write for application and machine scope keys and invalid values', async () => {
    const { configuration, settings } = create();
    await expect(
      settings.update('acadus.execution.timeoutSeconds', 10, 'workspace'),
    ).rejects.toThrow(/cannot be set for a workspace/);
    await expect(settings.update('acadus.execution.timeoutSeconds', 0, 'user')).rejects.toThrow(
      /at least 1/,
    );
    await expect(
      settings.update('acadus.latex.pdfSync', 'sometimes' as never, 'workspace'),
    ).rejects.toThrow(/must be one of/);
    await expect(settings.update('acadus.no.such.key' as never, 1, 'user')).rejects.toThrow(
      /Unknown setting/,
    );
    expect(configuration.writes).toEqual([]);
  });

  it('allows a workspace value for machine-overridable keys such as the executable paths', async () => {
    const { configuration, settings } = create();
    await settings.update('acadus.agents.claudeCli.executablePath', '/opt/claude', 'workspace');
    expect(configuration.writes).toHaveLength(1);
  });

  it('reports the changed Acadus keys to listeners and the callback, and ignores other changes', () => {
    const { configuration, settings, changed } = create();
    const seen: (readonly string[])[] = [];
    settings.onDidChange((event) => {
      seen.push(event.keys);
      expect(event.affects('acadus.latex.engine')).toBe(true);
      expect(event.affects('acadus.latex.pdfSync')).toBe(false);
    });
    configuration.change('editor.fontSize');
    expect(seen).toEqual([]);
    configuration.change('acadus.latex.engine', 'editor.fontSize');
    expect(seen).toEqual([['acadus.latex.engine']]);
    expect(changed).toEqual([['acadus.latex.engine']]);
  });

  it('stops listening to the editor after dispose', () => {
    const { configuration, settings } = create();
    expect(configuration.listenerCount).toBe(1);
    settings.dispose();
    expect(configuration.listenerCount).toBe(0);
  });
});
