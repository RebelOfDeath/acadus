import * as engine from '@acadus/tikz-engine';
import type { EditAction, SessionSnapshot } from '@acadus/tikz-engine';
import type { Editor, EditorState, IconSource } from '../../src/tikz/editor';
import { fakeIcons } from './fakeIcons';

/** An `Editor` on a real session: `run` applies the action to its own copy of the document. */
export class FakeEditor implements Editor {
  readonly engine = engine;
  readonly session = new engine.TikzSession();
  readonly runs: { action: EditAction; label: string }[] = [];
  readonly previews: (EditAction | null)[] = [];
  readonly inserted: { statements: string; label: string }[] = [];
  readonly messages: string[] = [];
  readonly icons: IconSource & { searches: string[] } = fakeIcons();
  source = '';
  #context = '';
  #listeners = new Set<() => void>();
  state: EditorState = {
    open: undefined,
    snapshot: undefined,
    selection: [],
    tool: 'select',
    settings: { snap: true, grid: true, autoPreview: false },
    preview: undefined,
    previewRunning: false,
    message: undefined,
  };

  static async open(source: string, context = ''): Promise<FakeEditor> {
    const editor = new FakeEditor();
    editor.#context = context;
    editor.state = {
      ...editor.state,
      open: {
        source,
        version: 1,
        title: 'figure.tex',
        figureIndex: 0,
        context,
        editable: true,
        settings: editor.state.settings,
        paperWidths: [{ label: 'Column width', widthPt: 241 }],
      },
    };
    await editor.#render(source);
    return editor;
  }

  get snapshot(): SessionSnapshot {
    return this.state.snapshot!;
  }

  async #render(source: string): Promise<void> {
    this.source = source;
    const snapshot = await this.session.update({ source, context: this.#context });
    this.#set({ snapshot });
  }

  #set(patch: Partial<EditorState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.#listeners) listener();
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async run(action: EditAction, label: string): Promise<boolean> {
    this.runs.push({ action, label });
    const outcome = this.session.apply(action);
    if (!outcome.ok) {
      this.notify(outcome.reason);
      return false;
    }
    await this.#render(outcome.source);
    if (outcome.selectIds) this.#set({ selection: outcome.selectIds });
    return true;
  }

  preview(action: EditAction | null): void {
    this.previews.push(action);
  }

  insert(snippet: { statements: string }, label: string): Promise<boolean> {
    this.inserted.push({ statements: snippet.statements, label });
    return Promise.resolve(true);
  }

  insertImages(): Promise<void> {
    return Promise.resolve();
  }

  select(ids: readonly string[], mode: 'replace' | 'toggle' | 'add' = 'replace'): void {
    const old = this.state.selection;
    const selection =
      mode === 'replace'
        ? [...ids]
        : mode === 'add'
          ? [...new Set([...old, ...ids])]
          : [...old.filter((id) => !ids.includes(id)), ...ids.filter((id) => !old.includes(id))];
    this.#set({ selection });
  }

  setTool(): void {}
  setSettings(): void {}
  renderPreview(): Promise<void> {
    return Promise.resolve();
  }

  notify(message: string | undefined): void {
    if (message) this.messages.push(message);
    this.#set({ message });
  }

  /** The id of the element whose node has this text. */
  byText(text: string): string {
    const element = this.snapshot.semantic.scene.elements.find(
      (candidate) => candidate.kind === 'Text' && candidate.text === text,
    );
    if (!element) throw new Error(`No node says ${text}.`);
    return element.sourceRef.sourceId;
  }
}
