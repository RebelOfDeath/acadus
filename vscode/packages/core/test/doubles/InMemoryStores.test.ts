import { describe, expect, it, vi } from 'vitest';
import { InMemorySecrets, InMemorySettings, InMemoryStateStore } from '../../src/testing';

describe('InMemorySettings', () => {
  it('returns defaults, then user values, then workspace values over user', async () => {
    const settings = new InMemorySettings();
    expect(settings.get('acadus.latex.engine')).toBe('latexmk');
    await settings.update('acadus.latex.engine', 'xelatex', 'user');
    expect(settings.get('acadus.latex.engine')).toBe('xelatex');
    await settings.update('acadus.latex.rootDocument', 'a.tex', 'user');
    await settings.update('acadus.latex.rootDocument', 'b.tex', 'workspace');
    expect(settings.get('acadus.latex.rootDocument')).toBe('b.tex');
    expect(settings.inspect('acadus.latex.rootDocument')).toEqual({
      default: '',
      user: 'a.tex',
      workspace: 'b.tex',
      effective: 'b.tex',
    });
  });

  it('removes a value with undefined', async () => {
    const settings = new InMemorySettings({ user: { 'acadus.latex.engine': 'xelatex' } });
    await settings.update('acadus.latex.engine', undefined, 'user');
    expect(settings.get('acadus.latex.engine')).toBe('latexmk');
  });

  it('refuses a workspace value for application and machine scoped keys, accepts it for resource keys', async () => {
    const settings = new InMemorySettings();
    await expect(settings.update('acadus.latex.engine', 'pdflatex', 'workspace')).rejects.toThrow(
      /application/,
    );
    await expect(
      settings.update('acadus.agents.codex.executablePath', 'x', 'workspace'),
    ).resolves.toBeUndefined();
    await expect(
      settings.update('acadus.manuscript.root', 'paper/', 'workspace'),
    ).resolves.toBeUndefined();
  });

  it('ignores a workspace value that was injected for an application key', () => {
    const settings = new InMemorySettings();
    settings.setRaw('acadus.latex.engine', 'pdflatex', 'workspace');
    expect(settings.get('acadus.latex.engine')).toBe('latexmk');
  });

  it('rejects invalid values in update', async () => {
    const settings = new InMemorySettings();
    await expect(settings.update('acadus.latex.engine', 'word' as never, 'user')).rejects.toThrow(
      /one of/,
    );
    await expect(settings.update('acadus.execution.timeoutSeconds', 0, 'user')).rejects.toThrow(
      /at least/,
    );
  });

  it('reads an invalid injected value as the default', () => {
    const settings = new InMemorySettings();
    settings.setRaw('acadus.execution.timeoutSeconds', 'soon', 'user');
    expect(settings.get('acadus.execution.timeoutSeconds')).toBe(300);
    expect(settings.inspect('acadus.execution.timeoutSeconds').user).toBeUndefined();
  });

  it('raises a change event with the affected keys', async () => {
    const settings = new InMemorySettings();
    const listener = vi.fn();
    settings.onDidChange(listener);
    await settings.update('acadus.latex.engine', 'pdflatex', 'user');
    const event = listener.mock.calls[0]![0] as { keys: string[]; affects(k: string): boolean };
    expect(event.keys).toEqual(['acadus.latex.engine']);
    expect(event.affects('acadus.latex.engine')).toBe(true);
    expect(event.affects('acadus.latex.rootDocument')).toBe(false);
    expect(settings.updates).toHaveLength(1);
  });

  it('keeps accepting events after a listener throws', async () => {
    const settings = new InMemorySettings();
    const second = vi.fn();
    settings.onDidChange(() => {
      throw new Error('x');
    });
    settings.onDidChange(second);
    await settings.update('acadus.latex.engine', 'pdflatex', 'user');
    expect(second).toHaveBeenCalled();
  });
});

describe('InMemorySecrets', () => {
  it('stores, reads, overwrites and deletes', async () => {
    const secrets = new InMemorySecrets({ a: '1' });
    expect(await secrets.get('a')).toBe('1');
    await secrets.set('a', '2');
    expect(await secrets.get('a')).toBe('2');
    await secrets.set('a', undefined);
    expect(await secrets.get('a')).toBeUndefined();
    expect(secrets.keys()).toEqual([]);
  });

  it('treats an empty value as deleted and records the writes', async () => {
    const secrets = new InMemorySecrets();
    await secrets.set('k', 'v');
    await secrets.set('k', '');
    expect(await secrets.get('k')).toBeUndefined();
    expect(secrets.writes.map((w) => w.value)).toEqual(['v', '']);
  });

  it('keeps keys with colons and unicode apart', async () => {
    const secrets = new InMemorySecrets();
    await secrets.set('acadus.overleaf.token:https://git.overleaf.com/ü', 'x');
    expect(await secrets.get('acadus.overleaf.token:https://git.overleaf.com/ü')).toBe('x');
    expect(await secrets.get('acadus.overleaf.token:default')).toBeUndefined();
  });
});

describe('InMemoryStateStore', () => {
  it('returns the default until a value is stored, and removes with undefined', async () => {
    const state = new InMemoryStateStore();
    expect(state.get('acadus.paperTemplate')).toBe('plain');
    await state.update('acadus.paperTemplate', 'acm');
    expect(state.get('acadus.paperTemplate')).toBe('acm');
    await state.update('acadus.paperTemplate', undefined);
    expect(state.get('acadus.paperTemplate')).toBe('plain');
  });

  it('reads a stored value of the wrong shape as the default', () => {
    const state = new InMemoryStateStore();
    state.setRaw('acadus.onboarding.dismissed', 'yes');
    state.setRaw('acadus.kb.servers', { not: 'a list' });
    state.setRaw('acadus.lastTargets', []);
    expect(state.get('acadus.onboarding.dismissed')).toBe(false);
    expect(state.get('acadus.kb.servers')).toEqual([]);
    expect(state.get('acadus.lastTargets')).toEqual({});
  });

  it('raises a change event', async () => {
    const state = new InMemoryStateStore();
    const listener = vi.fn();
    state.onDidChange(listener);
    await state.update('acadus.dismissed.init', true);
    expect(listener).toHaveBeenCalledWith({ key: 'acadus.dismissed.init' });
  });

  it('stores objects and lists of servers', async () => {
    const state = new InMemoryStateStore();
    await state.update('acadus.kb.servers', [
      { url: 'https://kb.example.org', email: 'a@b.c', rejected: false, checkedAt: '' },
    ]);
    expect(state.get('acadus.kb.servers')[0]?.email).toBe('a@b.c');
    await state.update('acadus.lastTargets', { train: 'cluster' });
    expect(state.get('acadus.lastTargets')).toEqual({ train: 'cluster' });
  });
});
