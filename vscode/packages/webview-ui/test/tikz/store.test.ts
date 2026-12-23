import * as engine from '@acadus/tikz-engine';
import { describe, expect, it } from 'vitest';
import type { MessageTransport } from '../../src/protocol';
import { Store } from '../../src/tikz/store';

interface Sent {
  type: string;
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
}

/** A host that records what the page asks for and answers when told to. */
function host(changedMeanwhile?: { source: string }) {
  const sent: Sent[] = [];
  let listener: ((message: unknown) => void) | null = null;
  const transport: MessageTransport = {
    onMessage: (value) => {
      listener = value;
      return () => (listener = null);
    },
    postMessage(message: unknown) {
      const m = message as Sent;
      sent.push(m);
      if (m.type === 'request' && m.method === 'renderPreview')
        queueMicrotask(() =>
          listener?.({
            type: 'response',
            id: m.id,
            ok: true,
            result: { ok: true, svg: '<svg/>', durationMs: 1, version: 1 },
          }),
        );
      if (m.type === 'request' && m.method === 'applyChange') {
        // The first change can find that the document is no longer the one the page had.
        const stale = changedMeanwhile && changes(sent).length === 1;
        queueMicrotask(() => {
          if (stale) emit('document', { ...changedMeanwhile, version: 2, context: '' });
          const result = stale
            ? { ok: false, stale: true, reason: 'The document changed meanwhile.' }
            : { ok: true, version: 99 };
          listener?.({ type: 'response', id: m.id, ok: true, result });
        });
      }
    },
  };
  const emit = (name: string, payload: unknown): void =>
    listener?.({ type: 'event', name, payload });
  return { sent, transport, emit };
}

const picture = (body: string) => `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}\n`;
const open = (source: string) => ({
  source,
  version: 1,
  title: 'a.tex',
  figureIndex: 0,
  context: '',
  editable: true,
  settings: { snap: false, grid: false, autoPreview: false },
  paperWidths: [],
});
const changes = (sent: Sent[]) => sent.filter((m) => m.method === 'applyChange');

describe('Store', () => {
  it('edits nothing while the newest source cannot be drawn', async () => {
    const { sent, transport, emit } = host();
    class Fragile extends engine.TikzSession {
      override update(input: Parameters<engine.TikzSession['update']>[0]) {
        if (input.source.includes('unfinished')) return Promise.reject(new Error('unfinished'));
        return super.update(input);
      }
    }
    const store = new Store(transport, { ...engine, TikzSession: Fragile });
    emit('open', open(picture('  \\node (a) at (0,0) {A};')));
    await store.sync();
    // The engine cannot draw this, and the old picture stays on screen.
    emit('document', {
      source: picture('  % unfinished\n  \\node (a) at (0,0) {A};'),
      version: 2,
      context: '',
    });
    await store.sync();
    expect(store.state.message).toContain('could not be drawn');

    expect(store.beginGesture()).toBeUndefined();
    const done = await store.run(
      { kind: 'updateNodeText', elementId: 'path:0', text: 'B' },
      'Edit text',
    );
    expect(done).toBe(false);
    expect(changes(sent)).toEqual([]);
    store.dispose();
  });

  it('sends the version the change was worked out on', async () => {
    const { sent, transport, emit } = host();
    const store = new Store(transport, engine);
    const source = picture('  \\node (a) at (0,0) {A};');
    emit('open', open(source));
    await store.sync();
    void store.transaction('Insert', async () => {
      // Someone types while the change is being worked out, as with a slow insert.
      emit('document', { source: `% new line\n${source}`, version: 2, context: '' });
      await Promise.resolve();
      return { ok: true, source: source.replace('{A}', '{B}') };
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(changes(sent)[0]?.params).toMatchObject({ baseVersion: 1 });
    store.dispose();
  });

  const first = picture('  \\node (a) at (0,0) {A};');
  const second = picture('  \\node (b) at (0,0) {B};');
  it.each([
    ['a picture was added above', 0, first, second + first, second.length],
    ['the picture was edited as well', 0, first, first.replace('(0,0)', '(1,0)'), 0],
    ['two pictures are alike', 1, first + first, second + first + first, 2 * first.length],
    ['its twin was deleted', 0, first + first, first, undefined],
    ['it is gone', 0, first + second, second, undefined],
  ])('retries on the same picture when %s', async (_, figureIndex, source, next, at) => {
    const { sent, transport, emit } = host({ source: next });
    const store = new Store(transport, engine);
    emit('open', { ...open(source), figureIndex });
    await store.sync();
    const done = await store.run(
      { kind: 'updateNodeText', elementId: 'path:0', text: 'C' },
      'Edit text',
    );
    expect(done).toBe(at !== undefined);
    if (at === undefined) {
      expect(changes(sent)).toHaveLength(1);
      expect(store.state.message).toContain('which picture');
    } else {
      const range = (changes(sent)[1]!.params as { range: { from: number } }).range;
      expect(range.from).toBeGreaterThanOrEqual(at);
      expect(range.from).toBeLessThan(at + first.length);
    }
    store.dispose();
  });

  it('marks the TeX preview as old when an image or an included file changes', async () => {
    const { transport, emit } = host();
    const store = new Store(transport, engine);
    emit('open', open(picture('  \\node (a) at (0,0) {A};')));
    await store.sync();
    await store.renderPreview();
    expect(store.state.preview?.outdated).toBe(false);
    emit('graphicsChanged', { names: [] });
    expect(store.state.preview?.outdated).toBe(true);
    store.dispose();
  });
});
