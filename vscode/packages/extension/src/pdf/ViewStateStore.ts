import path from 'node:path';
import type { ViewState } from '@acadus/webview-ui/src/pdf/protocol';

/** The part of `vscode.Memento` the store uses. */
export interface MementoLike {
  get<T>(key: string, defaultValue: T): T;
  update(key: string, value: unknown): PromiseLike<void>;
}

const KEY = 'acadus.pdf.viewState';
const MAX_ENTRIES = 100;
const SAVE_DELAY_MS = 500;

interface Entry extends ViewState {
  /** Time of the last update, to drop the least recently used entries. */
  t: number;
}

/** A key that treats macOS and Windows paths as case-insensitive, as their file systems are. */
export function pdfKey(pdfPath: string, platform: NodeJS.Platform = process.platform): string {
  const r = path.resolve(pdfPath);
  return platform === 'win32' || platform === 'darwin' ? r.toLowerCase() : r;
}

/**
 * Where each PDF was last viewed (MAN-59), so a new preview of the same PDF starts there. It lives in memory and
 * is written to `workspaceState` a moment after the last change, so a restart keeps it too (a proposed extension
 * of the plugin's in-memory behaviour).
 */
export class ViewStateStore {
  private readonly entries = new Map<string, Entry>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly memento: MementoLike | undefined,
    private readonly now: () => number = Date.now,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {
    const saved = memento?.get<Record<string, unknown>>(KEY, {}) ?? {};
    for (const [k, v] of Object.entries(saved)) {
      const e = readEntry(v);
      if (e) this.entries.set(k, e);
    }
  }

  get(pdfPath: string): ViewState | undefined {
    const e = this.entries.get(pdfKey(pdfPath, this.platform));
    if (!e) return undefined;
    return {
      zoom: e.zoom,
      page: e.page,
      fraction: e.fraction,
      ...(e.pdf !== undefined ? { pdf: e.pdf } : {}),
    };
  }

  set(pdfPath: string, state: ViewState): void {
    this.entries.set(pdfKey(pdfPath, this.platform), { ...state, t: this.now() });
    if (this.entries.size > MAX_ENTRIES) {
      const oldest = [...this.entries.entries()]
        .sort((a, b) => a[1].t - b[1].t)
        .slice(0, this.entries.size - MAX_ENTRIES);
      for (const [k] of oldest) this.entries.delete(k);
    }
    this.scheduleSave();
  }

  /** Write now (on deactivation). */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    await this.memento?.update(KEY, Object.fromEntries(this.entries));
  }

  dispose(): void {
    clearTimeout(this.timer);
  }

  private scheduleSave(): void {
    if (!this.memento || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.memento?.update(KEY, Object.fromEntries(this.entries));
    }, SAVE_DELAY_MS);
  }
}

function readEntry(v: unknown): Entry | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const o = v as Record<string, unknown>;
  const zoom = o['zoom'];
  const okZoom =
    zoom === 'width' ||
    zoom === 'page' ||
    (typeof zoom === 'number' && Number.isFinite(zoom) && zoom > 0);
  if (
    !okZoom ||
    typeof o['page'] !== 'number' ||
    typeof o['fraction'] !== 'number' ||
    typeof o['t'] !== 'number'
  )
    return undefined;
  const e: Entry = {
    zoom,
    page: Math.max(1, Math.floor(o['page'])),
    fraction: Math.min(1, Math.max(0, o['fraction'])),
    t: o['t'],
  };
  if (typeof o['pdf'] === 'string') e.pdf = o['pdf'];
  return e;
}
