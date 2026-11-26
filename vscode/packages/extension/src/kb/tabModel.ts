import type { HostedKb } from '@acadus/core';
import type { KbFailureAction, KbTabState, KbTheme } from '@acadus/webview-ui/kbtab/protocol';

/** The title of the tab: `Knowledge Base: <name>`, or `Knowledge Base` when the name is not known (parity item KB-34). */
export function tabTitle(name: string | undefined): string {
  return name !== undefined && name.trim() !== '' ? `Knowledge Base: ${name}` : 'Knowledge Base';
}

/**
 * Theme kinds of the editor (`vscode.ColorThemeKind`): 1 light, 2 dark, 3 high contrast, 4 high contrast light.
 * acadus-kb's web UI has a light and a dark theme, so each kind maps to the one of its brightness.
 */
export function themeOfKind(kind: number): KbTheme {
  return kind === 1 || kind === 4 ? 'light' : 'dark';
}

/**
 * One tab per knowledge base: the project's own local one is keyed by the folder (two folders may use two
 * knowledge bases), a hosted one by its address, so a subscribed knowledge base opens once for every folder.
 */
export function tabKey(workspaceRoot: string, hosted: HostedKb | undefined): string {
  return hosted === undefined
    ? `local:${workspaceRoot}`
    : `hosted:${hosted.server.replace(/\/+$/, '')}/kb/${hosted.slug}`;
}

/** The address of the page for the webview: the forwarded base of the proxy, with the proxy's path, theme and route. */
export function frameUrl(externalBase: string, proxyUrl: string, proxyOrigin: string): string {
  return `${externalBase.replace(/\/+$/, '')}${proxyUrl.slice(proxyOrigin.length)}`;
}

/** The host name of a forwarded address when it is not the machine itself: the proxy has to accept it in `Host`. */
export function forwardedHost(externalBase: string): string | undefined {
  let host: string;
  try {
    host = new URL(externalBase).hostname.toLowerCase();
  } catch {
    return undefined;
  }
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1'
    ? undefined
    : host;
}

const RETRY: KbFailureAction = { id: 'retry', label: 'Retry' };
const SIGN_IN: KbFailureAction = { id: 'signIn', label: 'Sign In…' };

/** The failure screen for a knowledge base that did not start or open, with the buttons that can fix it. */
export function failureState(
  reason: string,
  options: { hosted: boolean; toolMissing?: boolean },
): Extract<KbTabState, { phase: 'failed' }> {
  const verb = options.hosted ? 'open' : 'start';
  if (options.toolMissing === true) {
    return {
      phase: 'failed',
      title: 'acadus-kb is not installed',
      message: reason,
      actions: [
        { id: 'copyInstall', label: 'Copy Install Command' },
        { id: 'openSettings', label: 'Open Settings' },
        RETRY,
      ],
    };
  }
  if (options.hosted && /rejected the access token/i.test(reason)) {
    return {
      phase: 'failed',
      title: 'The server rejected the access token',
      message: reason,
      actions: [SIGN_IN, RETRY],
    };
  }
  if (options.hosted && /not signed in/i.test(reason)) {
    return {
      phase: 'failed',
      title: 'You are not signed in',
      message: reason,
      actions: [SIGN_IN, RETRY],
    };
  }
  return {
    phase: 'failed',
    title: `The knowledge base did not ${verb}`,
    message: reason,
    actions:
      options.hosted && /cannot read/i.test(reason)
        ? [SIGN_IN, RETRY]
        : [RETRY, { id: 'openSettings', label: 'Open Settings' }],
  };
}
