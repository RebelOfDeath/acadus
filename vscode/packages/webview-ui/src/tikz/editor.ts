import type { EditAction, SessionSnapshot, WorldPoint } from '@acadus/tikz-engine';
import type {
  EditorSettings,
  FoundIcon,
  IconStatus,
  ImportResult,
  OpenState,
  PreviewResult,
} from './protocol';

/** Icon search and the packs, which live with the host. */
export interface IconSource {
  status(): Promise<IconStatus>;
  search(query: string): Promise<{ icons: FoundIcon[]; problem?: string }>;
  setOnline(online: boolean): Promise<IconStatus>;
  changePack(id: string, installed: boolean): Promise<IconStatus>;
}

/** What the pointer does on the canvas. */
export type Tool =
  | 'select'
  | 'pan'
  | 'rectangle'
  | 'ellipse'
  | 'text'
  | 'line'
  | 'arrow'
  | 'connect'
  | 'path'
  | 'freehand';

export interface EditorState {
  open: OpenState | undefined;
  /** The picture as last rendered. During a drag this is the temporary picture, not the document. */
  snapshot: SessionSnapshot | undefined;
  /** Source ids in `snapshot`. They are positional: valid for this snapshot only. */
  selection: readonly string[];
  tool: Tool;
  settings: EditorSettings;
  /** The result of the last TeX preview, with whether the document has changed since. */
  preview: { result: PreviewResult; outdated: boolean } | undefined;
  previewRunning: boolean;
  /** One short sentence about the last thing that could not be done, for the status line. */
  message: string | undefined;
  /** Source the message is about. */
  messageRange?: { from: number; to: number } | undefined;
}

/**
 * What the canvas, the toolbar and the panels share. `store.ts` implements it. Components read `state`, listen with
 * `subscribe` and change the document only through these methods, never by posting to the host themselves.
 */
export interface Editor {
  readonly state: EditorState;
  readonly icons: IconSource;
  subscribe(listener: () => void): () => void;
  /** Apply one engine action as one undo step. Resolves to false, with `state.message` set, when it was refused. */
  run(action: EditAction, label: string): Promise<boolean>;
  /** Show what `action` would do without changing the document (scrubbing a number, a color). Null ends it. */
  preview(action: EditAction | null): void;
  /**
   * Insert TikZ statements inside the picture, moved so that their center is at `at` (the middle of the view when
   * omitted), renaming nodes that clash. `styles` are `name/.style={...}` entries the statements need; those the
   * document does not define yet are added to the options of the picture. One undo step.
   */
  insert(
    snippet: { statements: string; styles?: Readonly<Record<string, string>> },
    label: string,
    at?: WorldPoint,
  ): Promise<boolean>;
  /** Import image files and place them. */
  insertImages(images: readonly ImportResult[] | readonly File[], at?: WorldPoint): Promise<void>;
  select(ids: readonly string[], mode?: 'replace' | 'toggle' | 'add'): void;
  setTool(tool: Tool): void;
  setSettings(settings: Partial<EditorSettings>): void;
  renderPreview(): Promise<void>;
  notify(message: string | undefined): void;
}

/** Drag data type of a block dragged from the palette to the canvas. The data is the block's id. */
export const BLOCK_DRAG_TYPE = 'application/x-acadus-tikz-block';
