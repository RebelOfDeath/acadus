// The host of the slide editor page for the headless tests, on the side of Node: a deck in a temporary project, and the
// real services with real TeX. Files that would be saved or opened are kept in memory. Not shipped.
import { readFile, writeFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  type CompiledSlides,
  createWorkspace,
  DirectoryResources,
  FileDocuments,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  type PlatformServices,
  registerLatexServices,
  registerSlidesServices,
  registerTikzServices,
  SlideCompileServiceKey,
  SlideTemplateServiceKey,
  SystemClock,
} from '../../../../core/src';
import { createTestWorkspace } from '../../../../core/src/testing';
import type { FoundIcon } from '../../../src/tikz/protocol';
import { fakeIcons } from '../../tikz/fakeIcons';
import type { CompileResult, SlidesProtocol, ValueInfo } from '../../../src/slides/protocol';

type Requests = SlidesProtocol['requests'];
type Handlers = {
  [M in keyof Requests]: (params: Requests[M]['params']) => Promise<Requests[M]['result']>;
};

export interface HostOptions {
  /** An empty folder for the project and the caches. */
  dir: string;
  /** The folder `core/resources`. */
  resources: string;
  source: string;
  values?: ValueInfo[];
  tex?: boolean;
  editable?: boolean;
  /** What a search for icons finds. */
  icons?: FoundIcon[];
  send(message: unknown): Promise<void> | void;
}

export function createHost(options: HostOptions) {
  const root = path.join(options.dir, 'project');
  mkdirSync(path.join(root, 'figures'), { recursive: true });
  const file = path.join(root, 'talk.tex');
  const fs = new NodeFileSystem();
  const env = new NodeEnvironment({
    homeDir: path.join(options.dir, 'home'),
    env: { ...process.env, XDG_CACHE_HOME: path.join(options.dir, 'cache') },
  });
  const platform: PlatformServices = {
    ...createTestWorkspace().platform,
    fs,
    documents: new FileDocuments(fs),
    process: new NodeProcessRunner(env),
    env,
    clock: new SystemClock(),
    resources: new DirectoryResources(options.resources),
  };
  const workspace = createWorkspace({
    root,
    platform,
    registrations: [registerLatexServices, registerTikzServices, registerSlidesServices],
  });

  let { source } = options;
  let version = 1;
  let values = options.values ?? [];
  let tex = options.tex ?? true;
  const undo: string[] = [];
  const redo: string[] = [];
  const host = {
    root,
    labels: [] as string[],
    notices: [] as { name: string; payload: unknown }[],
    saved: [] as { name: string; data: Buffer }[],
    presented: [] as string[],
    compiles: [] as { scope: string; ms: number; ok: boolean }[],
    picked: [] as string[],
    get source() {
      return source;
    },
    get version() {
      return version;
    },
    /** Another editor changes the document. */
    type(text: string) {
      change(text);
      emitDocument();
    },
    setValues(next: ValueInfo[]) {
      values = next;
      return writeValues().then(() => emit('values', { values }));
    },
    setTex(on: boolean) {
      tex = on;
      emit('filesChanged', undefined);
    },
    emit,
    receive,
  };

  const emit_ = (message: unknown) => void options.send(message);
  function emit(name: string, payload: unknown) {
    emit_({ type: 'event', name, payload });
  }
  function change(text: string) {
    undo.push(source);
    redo.length = 0;
    source = text;
    version++;
  }
  const emitDocument = () => emit('document', { source, version, preamble: '' });
  const writeValues = () =>
    writeFile(
      path.join(root, 'acadus-values.tex'),
      values
        .map(
          ({ id, value }) =>
            `\\expandafter\\def\\csname acadus@${id}\\endcsname{${value.replace(/[%&_#$]/g, '\\$&')}}\n`,
        )
        .join(''),
    );
  const travel = (from: string[], to: string[]) => {
    const text = from.pop();
    if (text === undefined) return;
    to.push(source);
    source = text;
    version++;
    emitDocument();
  };

  const image = (name: string) => ({
    ok: true as const,
    image: { path: `figures/${name}`, widthCm: 6, heightCm: 4 },
  });

  const icons = fakeIcons(options.icons);
  const handlers: Handlers = {
    iconStatus: () => icons.status(),
    searchIcons: ({ query }) => icons.search(query),
    setOnlineIcons: ({ online }) => icons.setOnline(online),
    changeIconPack: ({ id, installed }) => icons.changePack(id, installed),
    async applyChanges({ baseVersion, changes, label }) {
      if (baseVersion !== version) return { ok: false, stale: true, reason: 'changed' };
      const sorted = [...changes].sort((a, b) => a.range.from - b.range.from);
      for (let i = 1; i < sorted.length; i++)
        if (sorted[i]!.range.from < sorted[i - 1]!.range.to) throw new Error('Changes overlap.');
      let text = source;
      for (const { range, text: value } of sorted.reverse())
        text = text.slice(0, range.from) + value + text.slice(range.to);
      change(text);
      host.labels.push(label);
      emitDocument();
      return { ok: true, version };
    },
    async compile({ source: marked, scope, lane }): Promise<CompileResult> {
      if (!tex) return { ok: false, kind: 'no-tex', problems: [] };
      const started = Date.now();
      const result = await workspace
        .get(SlideCompileServiceKey)
        .compile({ file, source, marked, scope, ...(lane ? { lane } : {}) });
      host.compiles.push({ scope, ms: Date.now() - started, ok: result.ok });
      const pages = ({ pdf, marks, overfull }: CompiledSlides) => ({
        pdfBase64: Buffer.from(pdf).toString('base64'),
        marks,
        overfull,
      });
      if (result.ok) return { ok: true, durationMs: result.durationMs, ...pages(result) };
      const { partial, ...failure } = result;
      return { ...failure, ...(partial ? { partial: pages(partial) } : {}) };
    },
    async importImage({ name, dataBase64 }) {
      await writeFile(path.join(root, 'figures', name), Buffer.from(dataBase64, 'base64'));
      return image(name);
    },
    pickImages: async () => host.picked.map(image),
    importUris: async ({ uris }) => uris.map((uri) => image(path.basename(uri))),
    async readImage({ name }) {
      const type = /\.png$/i.test(name) ? 'png' : /\.jpe?g$/i.test(name) ? 'jpeg' : undefined;
      if (!type) return null;
      const data = await readFile(path.join(root, name)).catch(() => undefined);
      return data ? { type, dataBase64: data.toString('base64') } : null;
    },
    async listTemplates() {
      const service = workspace.get(SlideTemplateServiceKey);
      return Promise.all(
        (await service.list()).map(async (template) => {
          const preview = await service.preview(template);
          return {
            id: template.id,
            name: template.name,
            description: template.description,
            origin: template.origin,
            missing: [],
            ...(preview ? { preview } : {}),
          };
        }),
      );
    },
    async applyTemplate({ id }) {
      const service = workspace.get(SlideTemplateServiceKey);
      const next = (await service.apply(id, { file, source })).edit.source;
      change(next);
      emitDocument();
      return { ok: true, version };
    },
    saveTemplate: async () => null,
    addTemplate: async () => null,
    async saveFile({ suggestedName, dataBase64 }) {
      host.saved.push({ name: suggestedName, data: Buffer.from(dataBase64, 'base64') });
      return true;
    },
    async present({ html }) {
      host.presented.push(html);
      return true;
    },
  };

  async function receive(message: {
    type: string;
    id?: number;
    method?: keyof Requests;
    params?: unknown;
    name?: string;
    payload?: unknown;
  }) {
    if (message.type === 'request') {
      try {
        const result = await handlers[message.method!](message.params as never);
        emit_({ type: 'response', id: message.id, ok: true, result });
      } catch (error) {
        emit_({
          type: 'response',
          id: message.id,
          ok: false,
          error: { message: error instanceof Error ? error.message : String(error) },
        });
      }
      return;
    }
    if (message.type !== 'notify') return;
    host.notices.push({ name: message.name!, payload: message.payload });
    if (message.name === 'undo') travel(undo, redo);
    else if (message.name === 'redo') travel(redo, undo);
    else if (message.name === 'ready') {
      await writeValues();
      await writeFile(file, source);
      emit('open', {
        source,
        version,
        title: 'talk.tex',
        preamble: '',
        editable: options.editable ?? true,
        settings: { snap: true, grid: false, notes: false },
        values,
        slide: 0,
      });
    }
  }
  return host;
}
