import { describe, expect, it } from 'vitest';
import {
  CommandRegistry,
  handlers,
  lazyHandlers,
  notAvailableMessage,
} from '../../../src/commands/CommandRegistry';
import { COMMAND_IDS, commandTitle } from '../../../src/contributes/commands';
import { HANDLER_SOURCES } from '../../../src/commands/handlers';

function create() {
  const reported: string[] = [];
  const context = { name: 'context' };
  const registry = new CommandRegistry(
    () => context,
    (id) => `Acadus: ${id}`,
    (message) => reported.push(message),
  );
  return { registry, reported, context };
}

describe('CommandRegistry', () => {
  it('runs a handler with the context and the arguments, and returns its result', async () => {
    const { registry, context } = create();
    registry.add(handlers({ 'acadus.a': (ctx, ...args) => ({ ctx, args }) }));
    expect(await registry.run('acadus.a', [1, 'two'])).toEqual({ ctx: context, args: [1, 'two'] });
  });

  it('says plainly that a command without a handler is not available yet, and returns undefined', async () => {
    const { registry, reported } = create();
    expect(await registry.run('acadus.unwired', [])).toBeUndefined();
    expect(reported).toEqual(['Acadus: acadus.unwired is not available in this build yet.']);
    expect(notAvailableMessage('Acadus: Sync')).toBe(
      'Acadus: Sync is not available in this build yet.',
    );
    expect(registry.isWired('acadus.unwired')).toBe(false);
  });

  it('loads a lazy module on the first call only', async () => {
    const { registry } = create();
    let loads = 0;
    registry.add(
      lazyHandlers(['acadus.x', 'acadus.y'], () => {
        loads += 1;
        return Promise.resolve({ 'acadus.x': () => 'x', 'acadus.y': () => 'y' });
      }),
    );
    expect(loads).toBe(0);
    expect(registry.isWired('acadus.y')).toBe(true);
    expect(await registry.run('acadus.x', [])).toBe('x');
    expect(await registry.run('acadus.y', [])).toBe('y');
    expect(loads).toBe(1);
  });

  it('awaits an asynchronous handler and passes its rejection on', async () => {
    const { registry } = create();
    registry.add(
      handlers({
        'acadus.ok': () => Promise.resolve(5),
        'acadus.fail': () => Promise.reject(new Error('boom')),
      }),
    );
    expect(await registry.run('acadus.ok', [])).toBe(5);
    await expect(registry.run('acadus.fail', [])).rejects.toThrow('boom');
  });

  it('refuses two sources for one command, and a source that does not define what it lists', async () => {
    const { registry } = create();
    registry.add(handlers({ 'acadus.a': () => 1 }));
    expect(() => registry.add(handlers({ 'acadus.a': () => 2 }))).toThrow(/already has a handler/);
    registry.add(lazyHandlers(['acadus.b'], () => Promise.resolve({})));
    await expect(registry.run('acadus.b', [])).rejects.toThrow(/does not define/);
  });

  it('lets a disposed source go, so the command is unwired again', async () => {
    const { registry, reported } = create();
    const handle = registry.add(handlers({ 'acadus.a': () => 1 }));
    expect(registry.wiredIds()).toEqual(['acadus.a']);
    handle.dispose();
    expect(registry.isWired('acadus.a')).toBe(false);
    await registry.run('acadus.a', []);
    expect(reported).toHaveLength(1);
  });
});

describe('the handler sources of the extension', () => {
  it('serve only commands that package.json declares', () => {
    const undeclared = HANDLER_SOURCES.flatMap((source) => source.ids).filter(
      (id) => !COMMAND_IDS.has(id),
    );
    expect(undeclared).toEqual([]);
  });

  it('claim every command once', () => {
    const ids = HANDLER_SOURCES.flatMap((source) => [...source.ids]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('wire the shell commands: settings, help, about, log, walkthrough, views and the PyCharm import', () => {
    const wired = new Set(HANDLER_SOURCES.flatMap((source) => [...source.ids]));
    for (const id of [
      'acadus.openSettings',
      'acadus.openDocs',
      'acadus.openDocsForView',
      'acadus.about',
      'acadus.showLog',
      'acadus.getStarted',
      'acadus.importPyCharmSettings',
      'acadus.overview',
      'acadus.provenance',
      'acadus.issues',
      'acadus.runs',
      'acadus.experiments',
      'acadus.zotero',
    ]) {
      expect(wired.has(id), id).toBe(true);
    }
  });

  it('give commands titles with the Acadus category in messages', () => {
    expect(commandTitle('acadus.about')).toBe('Acadus: About Acadus…');
    expect(commandTitle('acadus.unknown')).toBe('acadus.unknown');
  });
});
