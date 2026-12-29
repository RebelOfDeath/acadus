/** A slide editor session with a fake window and page, on a project on disk. `vscode` must be mocked before. */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type * as vscode from 'vscode';
import {
  createWorkspace,
  DirectoryResources,
  FileDocuments,
  type IconHttp,
  IconHttpKey,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  type ProcessRunner,
  registerLatexServices,
  registerSlidesServices,
  registerTikzServices,
} from '@acadus/core';
import { createTestWorkspace } from '@acadus/core/testing';
import type { useTempProjects } from '@acadus/core/testing/vitest';
import { DocumentVersions } from '../../src/page/versions';
import { SlideEditorSession, type SlidesHostContext } from '../../src/slides/session';
import { FakeUri, fakeVscode } from '../unit/fakeVscode';
import { fakeWebview } from '../unit/fakeWebview';

export const DECK = `\\documentclass[aspectratio=169]{beamer}
\\title{A talk}
\\begin{document}
\\begin{frame}{First}
  One
\\end{frame}
\\begin{frame}{Second}
  Two
\\end{frame}
\\end{document}
`;

const noNetwork = () => Promise.reject(new Error('Tests do not use the network.'));

const resources = fileURLToPath(new URL('../../../core/resources', import.meta.url));

export async function openSlides(
  temp: ReturnType<typeof useTempProjects>,
  options: {
    files?: Record<string, string>;
    file?: string;
    process?: ProcessRunner;
    iconHttp?: IconHttp['get'];
  } = {},
) {
  const name = options.file ?? 'talk.tex';
  const project = await temp.create(undefined, { files: { [name]: DECK, ...options.files } });
  const home = await temp.create();
  const fs = new NodeFileSystem();
  const env = new NodeEnvironment({
    homeDir: home.dir,
    env: { ...process.env, XDG_CACHE_HOME: home.resolve('cache') },
  });
  const workspace = createWorkspace({
    root: project.dir,
    platform: {
      ...createTestWorkspace().platform,
      fs,
      env,
      documents: new FileDocuments(fs),
      process: options.process ?? new NodeProcessRunner(env),
      resources: new DirectoryResources(resources),
    },
    registrations: [
      registerLatexServices,
      registerTikzServices,
      registerSlidesServices,
      (registry) => {
        registry.register(IconHttpKey, () => ({ get: options.iconHttp ?? noNetwork }));
      },
    ],
  });

  const uri = FakeUri.file(project.resolve(name));
  const document = await fakeVscode.module.workspace.openTextDocument(uri);
  /** What the person answers to the questions of the host. */
  const answers = {
    save: undefined as string | undefined,
    template: undefined as { name: string; inProject: boolean } | undefined,
    source: undefined as string | undefined,
  };
  const calls: unknown[][] = [];
  const note =
    (kind: string) =>
    (...args: unknown[]): void =>
      void calls.push([kind, ...args]);
  const asUri = (file: string | undefined) =>
    Promise.resolve(file === undefined ? undefined : (FakeUri.file(file) as unknown as vscode.Uri));
  const host: SlidesHostContext = {
    extensionUri: FakeUri.file('/extension') as unknown as vscode.Uri,
    log: {
      info: note('info'),
      warn: note('warn'),
      error: note('error'),
    } as unknown as vscode.LogOutputChannel,
    record: true,
    versions: new DocumentVersions(),
    sessions: new Set(),
    settings: () => ({ snap: true, grid: false, notes: true }),
    setSettings: (given) => Promise.resolve(note('settings')(given)),
    shownSlide: () => 1,
    rememberSlide: (deck, slide) => note('slide')(deck.toString(), slide),
    typing: note('typing'),
    askSave: (o) => {
      note('save')(o.defaultUri?.fsPath);
      return asUri(answers.save);
    },
    askTemplateName: () => Promise.resolve(answers.template),
    askTemplateSource: () => asUri(answers.source),
    present: (deck, html) => {
      note('present')(deck.fsPath, html);
      return Promise.resolve(true);
    },
    editDiagram: (deck, index) => note('diagram')(deck.fsPath, index),
  };

  const open = (kind: 'panel' | 'custom' = 'panel') => {
    const page = fakeWebview();
    const panel = {
      active: true,
      viewColumn: 2,
      onDidDispose: () => ({ dispose: () => {} }),
      reveal: () => {},
      webview: Object.assign(page.webview, {
        cspSource: 'https://assets.test',
        options: {},
        html: '',
        asWebviewUri: (u: FakeUri) => u,
      }),
    } as unknown as vscode.WebviewPanel;
    const session = new SlideEditorSession(
      host,
      workspace,
      panel,
      document as unknown as vscode.TextDocument,
      undefined,
      kind,
    );
    /** The payload of the last event of a kind. */
    const last = (event: string): Record<string, unknown> =>
      (page.events(event).at(-1)?.['payload'] ?? {}) as Record<string, unknown>;
    const wait = async (event: string, count = 1): Promise<Record<string, unknown>> => {
      const started = Date.now();
      while (page.events(event).length < count) {
        if (Date.now() - started > 5000) throw new Error(`No ${event}: ${JSON.stringify(calls)}`);
        await page.flush();
      }
      return last(event);
    };
    return {
      session,
      page,
      last,
      wait,
      async ready() {
        page.notify('ready');
        return await wait('open');
      },
      /** An edit of the page: the first `find` becomes `text`. */
      async change(edits: [find: string, text: string][], baseVersion?: number) {
        const source = document.getText().replaceAll('\r\n', '\n');
        const answer = await page.request('applyChanges', {
          baseVersion: baseVersion ?? last('document')['version'] ?? last('open')['version'],
          changes: edits.map(([find, text]) => {
            const from = source.indexOf(find);
            return { range: { from, to: from + find.length }, text };
          }),
          label: 'Test',
        });
        return answer['result'];
      },
    };
  };

  return {
    project,
    document,
    calls,
    answers,
    open,
    ...open(),
    /** Another program writes the file; the editor has not read it yet. */
    write: (text: string) => writeFile(uri.fsPath, text),
    read: () => readFile(uri.fsPath, 'utf8'),
  };
}
