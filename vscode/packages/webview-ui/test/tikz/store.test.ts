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
function host() {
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
      if (m.type === 'request' && m.method === 'applyChange')
        queueMicrotask(() =>
          listener?.({ type: 'response', id: m.id, ok: true, result: { ok: true, version: 99 } }),
        );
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
    const store = new Store(transport, engine);
    emit('open', open(picture('  \\node (a) at (0,0) {A};')));
    await store.sync();
    // Half typed: the engine cannot draw this, and the old picture stays on screen.
    emit('document', {
      source: picture('  \\draw decorate [decoration={crosses,\n  \\node (a) at (0,0) {A};'),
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
