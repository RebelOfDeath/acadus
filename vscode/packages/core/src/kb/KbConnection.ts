import { KbServers } from './KbServers';

/** How a project reaches its knowledge base. Kotlin: `KbConnectionKind`. */
export type KbConnectionKind = 'folder' | 'command' | 'server';

/** The labels of the three kinds, as the settings pages name them. */
export const KB_CONNECTION_LABELS: Readonly<Record<KbConnectionKind, string>> = {
  /** A folder on this machine, with acadus-kb run here. */
  folder: 'Local folder',
  /** acadus-kb run through a command prefix such as `docker exec -i NAME` or `ssh HOST`. */
  command: 'Command (Docker, SSH)',
  /** A hosted knowledge base on an acadus-kb org server. */
  server: 'Server',
};

/** The kind named by `id` (trimmed, case-insensitive); anything unknown is a folder. */
export function kbConnectionKindOf(id: string): KbConnectionKind {
  const wanted = id.trim().toLowerCase();
  return wanted === 'command' || wanted === 'server' ? wanted : 'folder';
}

/**
 * The connection settings of one project. `commandPrefix` is the program and arguments that run a command
 * somewhere else (the acadus-kb arguments are appended to it) and `remoteRoot` is the knowledge base's
 * folder as that command sees it; `serverUrl` and `serverSlug` name a hosted knowledge base. The fields of
 * the other kinds are ignored. Kotlin: `KbConnection`.
 */
export interface KbConnection {
  readonly kind: KbConnectionKind;
  readonly commandPrefix: readonly string[];
  readonly remoteRoot: string;
  readonly serverUrl: string;
  readonly serverSlug: string;
}

export const FOLDER_CONNECTION: KbConnection = Object.freeze({
  kind: 'folder',
  commandPrefix: [],
  remoteRoot: '',
  serverUrl: '',
  serverSlug: '',
});

/** `<server>/kb/<slug>` for a server connection that is complete, else `undefined`. */
export function hostedUrlOf(connection: KbConnection): string | undefined {
  return connection.kind === 'server' &&
    connection.serverUrl.trim() !== '' &&
    connection.serverSlug.trim() !== ''
    ? KbServers.kbUrl(connection.serverUrl, connection.serverSlug)
    : undefined;
}

/** Whether the fields the kind needs are filled in. */
export function isConnectionConfigured(connection: KbConnection): boolean {
  switch (connection.kind) {
    case 'folder':
      return true;
    case 'command':
      return connection.commandPrefix.length > 0;
    case 'server':
      return hostedUrlOf(connection) !== undefined;
  }
}

/** A short description for the status line and the agent tools. */
export function describeConnection(connection: KbConnection): string {
  switch (connection.kind) {
    case 'folder':
      return 'folder';
    case 'command':
      return (
        `command: ${connection.commandPrefix.join(' ')}` +
        (connection.remoteRoot.trim() !== '' ? ` (knowledge base at ${connection.remoteRoot})` : '')
      );
    case 'server':
      return hostedUrlOf(connection) ?? 'server (not set up)';
  }
}

/**
 * Splits a prefix as typed, the way IntelliJ's `ParametersListUtil.parse` does: whitespace separates
 * arguments, double quotes group an argument that holds spaces, a backslash before a quote makes the quote
 * literal, and single quotes group too except on Windows. No shell runs the result. Empty arguments are
 * dropped (`KbConnection.parsePrefix` filters them).
 */
export function parseCommandPrefix(
  text: string,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const input = text.trim();
  const supportSingleQuotes = platform !== 'win32';
  const params: string[] = [];
  let token = '';
  let inQuotes = false;
  let escapedQuote = false;
  let nonEmpty = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charAt(i);
    const isQuote = ch === '"' || (supportSingleQuotes && ch === "'");
    if (isQuote) {
      if (!escapedQuote) {
        inQuotes = !inQuotes;
        nonEmpty = true;
        continue;
      }
      escapedQuote = false;
    } else if (/\s/u.test(ch)) {
      if (!inQuotes) {
        if (token.length > 0 || nonEmpty) {
          params.push(token);
          token = '';
          nonEmpty = false;
        }
        continue;
      }
    } else if (ch === '\\' && i < input.length - 1) {
      const next = input.charAt(i + 1);
      if (next === '"' || (supportSingleQuotes && next === "'")) {
        escapedQuote = true;
        continue;
      }
    }
    token += ch;
  }
  if (token.length > 0 || nonEmpty) params.push(token);
  return params.filter((p) => p.length > 0);
}
