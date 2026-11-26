import { describe, expect, it, vi } from 'vitest';
import { makeNonce, pageHtml } from '../../../src/views/html';
import {
  commandHandler,
  isCommandAllowed,
  RequestError,
  ViewEndpoint,
} from '../../../src/views/messaging';
import { FakeWebview, settle } from './harness';

interface Spec {
  requests: {
    double: { params: { n: number }; result: number };
    boom: { params: void; result: void };
  };
  events: { state: { v: number } };
  notifications: { picked: { id: string } };
}

function endpoint(webview = new FakeWebview(), notifications = {}) {
  const logged: string[] = [];
  const instance = new ViewEndpoint<Spec>(webview, {
    requests: {
      double: ({ n }: { n: number }) => n * 2,
      boom: () => {
        throw new Error('exploded');
      },
      command: () => Promise.resolve('ran'),
    },
    notifications: notifications,
    log: {
      warn: (m) => void logged.push(`warn ${m}`),
      error: (m) => void logged.push(`error ${m}`),
    },
  });
  return { webview, instance, logged };
}

describe('ViewEndpoint', () => {
  it('answers a request with its id', async () => {
    const { webview } = endpoint();
    expect(await webview.request(7, 'double', { n: 4 })).toEqual({
      type: 'response',
      id: 7,
      ok: true,
      result: 8,
    });
  });

  it('answers an unknown method with an error and does not run inherited properties', async () => {
    const { webview } = endpoint();
    expect(await webview.request(1, 'nope')).toMatchObject({
      ok: false,
      error: { code: 'unknown-method' },
    });
    expect(await webview.request(2, 'constructor')).toMatchObject({
      ok: false,
      error: { code: 'unknown-method' },
    });
    expect(await webview.request(3, '__proto__')).toMatchObject({
      ok: false,
      error: { code: 'unknown-method' },
    });
  });

  it('turns a throwing handler into an error response and logs it', async () => {
    const { webview, logged } = endpoint();
    expect(await webview.request(1, 'boom')).toMatchObject({
      ok: false,
      error: { message: 'exploded' },
    });
    expect(logged.join()).toContain('exploded');
  });

  it('passes a RequestError message and code to the page without logging it as a failure', async () => {
    const webview = new FakeWebview();
    const logged: string[] = [];
    new ViewEndpoint<Spec>(webview, {
      requests: {
        double: () => {
          throw new RequestError('No logs.', 'no-logs');
        },
        boom: () => undefined,
        command: () => undefined,
      },
      log: { warn: () => undefined, error: (m) => void logged.push(m) },
    });
    expect(await webview.request(1, 'double', { n: 1 })).toMatchObject({
      ok: false,
      error: { message: 'No logs.', code: 'no-logs' },
    });
    expect(logged).toEqual([]);
  });

  it('ignores messages that are not part of the protocol', async () => {
    const { webview, logged } = endpoint();
    webview.send('hello');
    webview.send({ type: 'request', id: 'x', method: 'double' });
    webview.send({ type: 'event', name: 'x' });
    await settle();
    expect(webview.posted).toEqual([]);
    expect(logged).toHaveLength(3);
  });

  it('passes notifications on and survives a handler that throws', () => {
    const picked = vi.fn();
    const { webview, logged } = endpoint(new FakeWebview(), {
      picked,
      ready: () => {
        throw new Error('bad');
      },
    });
    webview.send({ type: 'notify', name: 'picked', payload: { id: 'a' } });
    webview.send({ type: 'notify', name: 'ready' });
    expect(picked).toHaveBeenCalledWith({ id: 'a' });
    expect(logged.join()).toContain('bad');
  });

  it('logs an error notification from the page', () => {
    const { webview, logged } = endpoint();
    webview.send({
      type: 'notify',
      name: 'error',
      payload: { message: 'it broke', stack: 'at x' },
    });
    expect(logged.join()).toContain('it broke');
  });

  it('pushes events and reports a webview that is gone', async () => {
    const { webview, instance } = endpoint();
    expect(await instance.emit('state', { v: 1 })).toBe(true);
    expect(webview.events('state')).toEqual([{ v: 1 }]);
    webview.postResult = false;
    expect(await instance.emit('state', { v: 2 })).toBe(false);
  });

  it('does nothing after dispose', async () => {
    const { webview, instance } = endpoint();
    instance.dispose();
    webview.send({ type: 'request', id: 1, method: 'double', params: { n: 1 } });
    await settle();
    expect(webview.posted).toEqual([]);
    expect(await instance.emit('state', { v: 1 })).toBe(false);
  });

  it('does not answer a request that was in flight when the view closed', async () => {
    const webview = new FakeWebview();
    let release: (value: number) => void = () => undefined;
    const instance = new ViewEndpoint<Spec>(webview, {
      requests: {
        double: () => new Promise<number>((resolve) => (release = resolve)),
        boom: () => undefined,
        command: () => undefined,
      },
      log: { warn: () => undefined, error: () => undefined },
    });
    webview.send({ type: 'request', id: 1, method: 'double', params: { n: 1 } });
    instance.dispose();
    release(2);
    await settle();
    expect(webview.posted).toEqual([]);
  });
});

describe('commands from a webview', () => {
  it('allows acadus commands and a short list of editor commands only', () => {
    expect(isCommandAllowed('acadus.regenerateAllStale')).toBe(true);
    expect(isCommandAllowed('acadus.zotero.addToBibliography')).toBe(true);
    expect(isCommandAllowed('workbench.action.openSettings')).toBe(true);
    expect(isCommandAllowed('workbench.action.terminal.new')).toBe(false);
    expect(isCommandAllowed('vscode.open')).toBe(false);
    expect(isCommandAllowed('acadus')).toBe(false);
    expect(isCommandAllowed('acadus.')).toBe(false);
    expect(isCommandAllowed('notacadus.x')).toBe(false);
    expect(isCommandAllowed('acadus.x; rm')).toBe(false);
  });

  it('runs an allowed command with its arguments and refuses another', async () => {
    const execute = vi.fn((_id: string, _args: readonly unknown[]) => Promise.resolve('ok'));
    const handler = commandHandler(execute);
    expect(await handler({ id: 'acadus.cancelRun', args: ['r1'] })).toBe('ok');
    expect(execute).toHaveBeenCalledWith('acadus.cancelRun', ['r1']);
    await expect(handler({ id: 'workbench.action.quit' })).rejects.toMatchObject({
      code: 'command-refused',
    });
    await expect(handler({} as never)).rejects.toMatchObject({ code: 'command-refused' });
    await expect(handler(undefined as never)).rejects.toMatchObject({ code: 'command-refused' });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('treats arguments that are not a list as none', async () => {
    const execute = vi.fn((_id: string, _args: readonly unknown[]) => Promise.resolve(undefined));
    await commandHandler(execute)({ id: 'acadus.about', args: 'x' as never });
    expect(execute).toHaveBeenCalledWith('acadus.about', []);
  });
});

describe('pageHtml', () => {
  const html = pageHtml({
    cspSource: 'https://webview.test',
    nonce: 'abc123',
    scriptUri: 'https://webview.test/a.js',
    styleUri: 'https://webview.test/a.css',
    title: 'Runs <view>',
  });

  it('allows scripts only by nonce and nothing from the network', () => {
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("script-src 'nonce-abc123'");
    expect(html).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(html).toContain('<script nonce="abc123" src="https://webview.test/a.js">');
  });

  it('has no inline script or style and escapes the title', () => {
    expect(html).not.toMatch(/<script(?![^>]*src=)/);
    expect(html).not.toContain('style="');
    expect(html).toContain('Runs &lt;view&gt;');
    expect(html).toContain('<html lang="en">');
  });

  it('makes a different nonce each time from the bytes it is given', () => {
    let counter = 0;
    const random = (n: number) => Uint8Array.from({ length: n }, () => counter++);
    expect(makeNonce(random)).not.toBe(makeNonce(random));
    expect(makeNonce(random)).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });
});
