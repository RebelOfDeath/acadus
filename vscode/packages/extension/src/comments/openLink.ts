import { isSafeRelativePath, type LinkKind } from '@acadus/core';

/** What the links of a comment reach in the editor. Each says `false` when there is nothing to show. */
export interface LinkTargets {
  run(id: string): Promise<boolean>;
  /** A tracked value or figure of the manifest. */
  artifact(id: string): Promise<boolean>;
  paper(id: string): Promise<boolean>;
  commit(hash: string): Promise<boolean>;
  /** A file of the project; `line` is 1-based. */
  file(path: string, line: number | null): Promise<boolean>;
  message(text: string): void;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.:+-]*$/;
const COMMIT = /^[0-9a-fA-F]{7,64}$/;

const NOUNS: Readonly<Record<Exclude<LinkKind, 'web'>, string>> = {
  run: 'run',
  value: 'value',
  figure: 'figure',
  paper: 'paper',
  commit: 'commit',
  file: 'file',
};

/** Open a link of a comment. The arguments come from a command link, so they are checked again. */
export async function openCommentLink(
  targets: LinkTargets,
  kind: unknown,
  target: unknown,
  line: unknown,
): Promise<void> {
  if (typeof kind !== 'string' || typeof target !== 'string') return;
  let open: () => Promise<boolean>;
  if (kind === 'file' && isSafeRelativePath(target)) {
    open = () => targets.file(target, typeof line === 'number' && line >= 1 ? line : null);
  } else if (kind === 'commit' && COMMIT.test(target)) open = () => targets.commit(target);
  else if (kind === 'run' && NAME.test(target)) open = () => targets.run(target);
  else if (kind === 'paper' && NAME.test(target)) open = () => targets.paper(target);
  else if ((kind === 'value' || kind === 'figure') && NAME.test(target)) {
    open = () => targets.artifact(target);
  } else return;
  if (!(await open())) {
    targets.message(`The ${NOUNS[kind]} '${target}' was not found.`);
  }
}
