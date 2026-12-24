// An in-memory host for the diagram editor, for the dev harness and the end-to-end script. Not shipped.
import { fakeIcons } from '../fakeIcons';
import type { GraphicAsset } from '@acadus/tikz-engine';
import type { ImportedImage, OpenState, TikzProtocol } from '../../../src/tikz/protocol';

interface Message {
  type: string;
  id?: number;
  method?: keyof TikzProtocol['requests'];
  name?: string;
  params?: Record<string, unknown>;
  payload?: unknown;
}

class FakeHost {
  source = '';
  version = 1;
  context = '';
  onmessage: ((message: unknown) => void) | null = null;
  undoStack: string[] = [];
  redoStack: string[] = [];
  edits: { label: string; text: string }[] = [];
  notices: { name: string; payload: unknown }[] = [];
  images = new Map<string, GraphicAsset>();
  previewResult: 'ok' | 'no-tex' | 'failed' = 'ok';
  /** Delay before applyChange is handled, to provoke stale edits. */
  applyDelayMs = 0;
  settings = { snap: true, grid: true, autoPreview: false };

  send(message: unknown): void {
    setTimeout(() => this.onmessage?.(message), 0);
  }

  emit(name: string, payload: unknown): void {
    this.send({ type: 'event', name, payload });
  }

  open(source: string, extra: Partial<OpenState> = {}): void {
    this.source = source;
    this.version += 1;
    this.context = extra.context ?? '';
    this.undoStack = [];
    this.redoStack = [];
    this.edits = [];
    this.emit('open', {
      source,
      version: this.version,
      title: 'pipeline.tex',
      figureIndex: 0,
      context: this.context,
      editable: true,
      settings: this.settings,
      paperWidths: [
        { label: 'Column width', widthPt: 234 },
        { label: 'Text width', widthPt: 487 },
      ],
      icons: true,
      ...extra,
    } satisfies OpenState);
  }

  /** Someone typed in the source editor, or an agent wrote the file. */
  type(source: string): void {
    this.undoStack.push(this.source);
    this.redoStack = [];
    this.source = source;
    this.version += 1;
    this.changed();
  }

  changed(): void {
    this.emit('document', { source: this.source, version: this.version, context: this.context });
  }

  postMessage(data: unknown): void {
    const message = data as Message;
    if (message.type === 'request') {
      setTimeout(
        () =>
          void this.answer(message).then(
            (result) => this.send({ type: 'response', id: message.id, ok: true, result }),
            (error: Error) =>
              this.send({
                type: 'response',
                id: message.id,
                ok: false,
                error: { message: error.message },
              }),
          ),
        message.method === 'applyChange' ? this.applyDelayMs : 0,
      );
      return;
    }
    this.notices.push({ name: message.name!, payload: message.payload });
    if (message.name === 'ready') this.onReady?.();
    else if (message.name === 'undo' || message.name === 'redo') {
      const [from, to] =
        message.name === 'undo'
          ? [this.undoStack, this.redoStack]
          : [this.redoStack, this.undoStack];
      const next = from.pop();
      if (next === undefined) return;
      to.push(this.source);
      this.source = next;
      this.version += 1;
      this.changed();
    }
  }

  readonly icons = fakeIcons();
  onReady: (() => void) | undefined;

  async answer(message: Message): Promise<unknown> {
    const params = message.params as never;
    switch (message.method!) {
      case 'applyChange': {
        const p = params as TikzProtocol['requests']['applyChange']['params'];
        if (p.baseVersion !== this.version) return { ok: false, stale: true, reason: 'stale' };
        const next = this.source.slice(0, p.range.from) + p.text + this.source.slice(p.range.to);
        this.edits.push({ label: p.label, text: p.text });
        this.type(next);
        return { ok: true, version: this.version };
      }
      case 'loadGraphics': {
        const { names } = params as { names: string[] };
        return Object.fromEntries(
          names.map((n) => [n, this.images.get(n) ?? { status: 'missing' }]),
        );
      }
      case 'importImage': {
        const p = params as TikzProtocol['requests']['importImage']['params'];
        if (p.mimeType === 'image/svg+xml') return { ok: false, needsRaster: true };
        const head = atob(p.dataBase64.slice(0, 64));
        const u32 = (at: number) =>
          [0, 1, 2, 3].reduce((n, i) => n * 256 + head.charCodeAt(at + i), 0);
        const asset: GraphicAsset = {
          status: 'resolved',
          mimeType: 'image/png',
          dataBase64: p.dataBase64,
          widthPt: u32(16),
          heightPt: u32(20),
          revision: String(this.images.size + 1),
        };
        const image: ImportedImage = { path: `figures/${p.name}`, asset };
        this.images.set(image.path, asset);
        return { ok: true, image };
      }
      case 'iconStatus':
        return this.icons.status();
      case 'searchIcons':
        return this.icons.search((message.params as { query: string }).query);
      case 'setOnlineIcons':
        return this.icons.setOnline((message.params as { online: boolean }).online);
      case 'changeIconPack': {
        const { id, installed } = message.params as { id: string; installed: boolean };
        return this.icons.changePack(id, installed);
      }
      case 'pickImages':
      case 'importUris':
        return [];
      case 'renderPreview': {
        const { version } = params as { version: number };
        if (this.previewResult === 'no-tex')
          return { ok: false, kind: 'no-tex', problems: [], version };
        if (this.previewResult === 'failed') {
          return {
            ok: false,
            kind: 'failed',
            problems: [{ message: 'Undefined control sequence \\foo.', line: 3 }],
            log: '! Undefined control sequence.',
            version,
          };
        }
        const svg =
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 80" width="200" height="80"><rect x="20" y="20" width="60" height="40" fill="none" stroke="black"/><text x="30" y="45" font-size="12">preview</text></svg>';
        return { ok: true, svg, durationMs: 1, version };
      }
      case 'addLibraries': {
        const { libraries } = params as { libraries: string[] };
        this.context = `${this.context}\n\\usetikzlibrary{${libraries.join(',')}}`;
        this.version += 1;
        this.changed();
        return true;
      }
      case 'exportPicture':
        return true;
    }
  }
}

const host = new FakeHost();
const w = window as unknown as { acadusHost: FakeHost; fakeHost: FakeHost };
w.acadusHost = host;
w.fakeHost = host;
