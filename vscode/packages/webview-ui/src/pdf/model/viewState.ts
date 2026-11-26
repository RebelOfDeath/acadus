import { clamp, clampZoom } from './layout';
import type { ViewState, ZoomMode } from '../protocol';

/** Reads a value from `getState` or from the host and returns a safe view state, or `undefined` when it is not one. */
export function parseViewState(value: unknown): ViewState | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const zoom = parseZoom(v['zoom']);
  const page =
    typeof v['page'] === 'number' && Number.isFinite(v['page'])
      ? Math.max(1, Math.floor(v['page']))
      : 1;
  const fraction =
    typeof v['fraction'] === 'number' && Number.isFinite(v['fraction'])
      ? clamp(v['fraction'], 0, 1)
      : 0;
  if (zoom === undefined && v['page'] === undefined) return undefined;
  const state: ViewState = { zoom: zoom ?? 'width', page, fraction };
  if (typeof v['pdf'] === 'string') state.pdf = v['pdf'];
  return state;
}

function parseZoom(z: unknown): ZoomMode | undefined {
  if (z === 'width' || z === 'page') return z;
  if (typeof z === 'number' && Number.isFinite(z) && z > 0) return clampZoom(z);
  return undefined;
}

/** A state for a document with `pages` pages: the page is clamped into range. */
export function fitToDocument(state: ViewState, pages: number): ViewState {
  return { ...state, page: clamp(state.page, 1, Math.max(1, pages)) };
}

/**
 * The state to restore when a document is opened: the webview's own `getState` wins (it is the freshest,
 * kept by VS Code across hide and show), but only for the same PDF; then the host's remembered position.
 */
export function chooseRestore(
  webviewState: unknown,
  hostState: ViewState | undefined,
  pdfPath: string,
): ViewState | undefined {
  const own = parseViewState(webviewState);
  if (own && (own.pdf === undefined || own.pdf === pdfPath)) return own;
  return hostState ? parseViewState(hostState) : undefined;
}
