/**
 * The messages between the tab page and the knowledge base page in its frame. The frame's script is the bridge
 * of the proxy (`KbReverseProxy` in core); these functions read what it sends and build what it understands.
 * Everything from the frame is untrusted data, so a message counts only when it comes from the frame's own
 * window and origin and has the exact shape.
 */

export type FrameMessage =
  | { readonly type: 'location'; readonly hash: string }
  | { readonly type: 'openExternal'; readonly url: string };

export interface FrameMessageEvent {
  readonly data: unknown;
  readonly origin: string;
  readonly source: unknown;
}

/** A link target the system browser may open: `http` and `https` only. */
export function isOpenableUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 4096) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** The message of the frame in `event`, or `undefined` when it is not one the tab acts on. */
export function readFrameMessage(
  event: FrameMessageEvent,
  frameWindow: unknown,
  frameOrigin: string,
): FrameMessage | undefined {
  // A frame that is not there (no window) never matches: a message without a source is not the frame's.
  if (frameWindow === null || frameWindow === undefined) return undefined;
  if (event.source !== frameWindow || event.origin !== frameOrigin) return undefined;
  const data = event.data;
  if (typeof data !== 'object' || data === null) return undefined;
  const record = data as Record<string, unknown>;
  if (record['type'] === 'acadus-location') {
    const hash = record['hash'];
    return typeof hash === 'string' && hash.length <= 2048 && (hash === '' || hash.startsWith('#'))
      ? { type: 'location', hash }
      : undefined;
  }
  if (record['type'] === 'acadus-open-external') {
    return isOpenableUrl(record['url']) ? { type: 'openExternal', url: record['url'] } : undefined;
  }
  return undefined;
}

/** The message that moves the page to a route. */
export function routeMessage(route: string): { type: 'acadus-route'; route: string } {
  return { type: 'acadus-route', route };
}

export function themeMessage(theme: 'light' | 'dark'): { type: 'acadus-theme'; theme: string } {
  return { type: 'acadus-theme', theme };
}
