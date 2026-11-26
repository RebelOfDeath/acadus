/** A URI as the editor passes it: only the parts these helpers read. */
export interface UriLike {
  readonly scheme: string;
  readonly fsPath: string;
}

function isUriLike(value: unknown): value is UriLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as UriLike).scheme === 'string' &&
    typeof (value as UriLike).fsPath === 'string'
  );
}

/**
 * What a command of this workstream was asked to act on. Callers pass it in several forms: an explorer click
 * (a URI and the list of selected URIs), a CodeLens or the knowledge base toolbar (an object), or an id typed by
 * another command or an agent (a string).
 */
export interface CommandTarget {
  /** The root of the workspace folder the caller belongs to. */
  readonly root: string | undefined;
  readonly ideaId: string | undefined;
  readonly planId: string | undefined;
  /** The first URI, for commands that act on one file. */
  readonly uri: UriLike | undefined;
  /** Every selected URI. */
  readonly uris: readonly UriLike[];
}

const IDEA_ID = /^idea-[a-z0-9-]+-[a-z2-7]{6}$/;
const PLAN_ID = /^plan-[a-z0-9-]+$/;

/** Reads the arguments of a command invocation. Unknown shapes read as no target. */
export function commandTarget(argument: unknown, rest: readonly unknown[] = []): CommandTarget {
  let root: string | undefined;
  let ideaId: string | undefined;
  let planId: string | undefined;
  const uris: UriLike[] = [];
  const addUri = (value: unknown): void => {
    if (isUriLike(value)) uris.push(value);
    else if (Array.isArray(value)) value.forEach(addUri);
  };
  if (typeof argument === 'string') {
    if (IDEA_ID.test(argument)) ideaId = argument;
    else if (PLAN_ID.test(argument)) planId = argument;
  } else if (isUriLike(argument) || Array.isArray(argument)) {
    addUri(argument);
  } else if (typeof argument === 'object' && argument !== null) {
    const bag = argument as Record<string, unknown>;
    if (typeof bag['workspace'] === 'string') root = bag['workspace'];
    if (typeof bag['ideaId'] === 'string' && IDEA_ID.test(bag['ideaId'])) ideaId = bag['ideaId'];
    if (typeof bag['planId'] === 'string' && PLAN_ID.test(bag['planId'])) planId = bag['planId'];
    addUri(bag['resourceUri']);
    addUri(bag['uri']);
  }
  for (const item of rest) addUri(item);
  // The explorer passes the clicked item first and then all selected ones, which include it.
  const unique = [...new Map(uris.map((uri) => [uri.fsPath, uri])).values()];
  return { root, ideaId, planId, uri: unique[0], uris: unique };
}

/**
 * The arguments a toolbar button of the knowledge base tab passes: the workspace the tab belongs to, so a window
 * with several folders does not ask which one, and the idea the page shows.
 */
export function toolbarArguments(
  commandId: string,
  args: readonly unknown[],
  workspaceRoot: string,
): readonly unknown[] {
  switch (commandId) {
    case 'acadus.implementation.planFromIdea':
    case 'acadus.trajectory.show': {
      const idea = typeof args[0] === 'string' ? args[0] : undefined;
      return [{ workspace: workspaceRoot, ...(idea !== undefined ? { ideaId: idea } : {}) }];
    }
    case 'acadus.knowledgeBase.sync':
      return [{ workspace: workspaceRoot }];
    default:
      return args;
  }
}
