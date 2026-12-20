import * as vscode from 'vscode';
import type { BibSyncOutcome, ZoteroItem } from '@acadus/core';
import type { ZItem } from '@acadus/webview-ui/views/zotero/protocol';
import { stringArgument } from '../arguments';
import type { CommandContext } from '../commands';
import { fromZItem, plural } from './model';

/** The items a command argument holds: the rows of the view (an array or one row), or a menu context with `items`. */
function itemsFrom(argument: unknown, prefer: 'items' | 'missing' = 'items'): ZoteroItem[] {
  const bag =
    typeof argument === 'object' && argument !== null ? (argument as Record<string, unknown>) : {};
  const list = (value: unknown): unknown[] | undefined =>
    Array.isArray(value) ? value : undefined;
  const rows: unknown[] = Array.isArray(argument)
    ? argument
    : ((prefer === 'missing' ? list(bag['missing']) : undefined) ??
      list(bag['items']) ??
      (argument ? [argument] : []));
  return rows
    .filter(
      (row): row is ZItem =>
        typeof row === 'object' && row !== null && typeof (row as ZItem).key === 'string',
    )
    .map(fromZItem);
}

/** The status line after adding: the outcome of one item, or counts for several. Kotlin: `ZoteroReferencesPanel`. */
export function addStatus(
  outcomes: readonly BibSyncOutcome[],
  bibliographyDeclared: boolean,
): string {
  const added = outcomes.filter((o) => o.success).length;
  let status: string;
  if (outcomes.length === 1) status = outcomes[0]?.message ?? '';
  else if (added === outcomes.length) status = `${plural(added, 'reference')} added.`;
  else status = `${added} added, ${outcomes.length - added} not added.`;
  if (added > 0 && !bibliographyDeclared) {
    status += ' The manuscript has no \\bibliography{} or \\addbibresource{} for it yet.';
  }
  return status;
}

async function addItems(context: CommandContext, items: readonly ZoteroItem[]): Promise<string> {
  const view = context.hub.context;
  if (!view || items.length === 0) return '';
  const prompts = view.workspace.platform.prompts;
  const outcomes = await prompts.withProgress(
    {
      title: `Adding ${plural(items.length, 'reference')}…`,
      location: 'window',
      cancellable: false,
    },
    () => view.ports.bibliography.add(items),
  );
  const declared = outcomes.some((o) => o.success)
    ? await view.ports.bibliography.isBibliographyDeclared()
    : true;
  const failures = outcomes.filter((o) => !o.success).map((o) => o.message);
  if (items.length > 1 && failures.length > 0) {
    void prompts.notify({ level: 'warning', message: 'Zotero', detail: failures.join('\n') });
  }
  context.reloadZotero('tracked');
  return addStatus(outcomes, declared);
}

type Handler = (...args: unknown[]) => unknown;

/** The Zotero commands of the view (parity items REF-24 to REF-30, ACT-69 to ACT-74). */
export function zoteroHandlers(context: CommandContext): Record<string, Handler> {
  return {
    'acadus.zotero.refresh': () => context.reloadZotero('all'),
    'acadus.zotero.addToBibliography': (argument) =>
      addItems(context, itemsFrom(argument, 'missing')),
    'acadus.zotero.addAllInCollection': async (argument) => {
      const items = itemsFrom(argument);
      const bag =
        typeof argument === 'object' && argument !== null
          ? (argument as Record<string, unknown>)
          : {};
      const collection = stringArgument(bag, 'collectionName') ?? 'the collection';
      const library = stringArgument(bag, 'libraryName') ?? '';
      if (items.length === 0) return '';
      const confirmed = await context.hub.workspace?.platform.prompts.confirm({
        title: 'Zotero',
        message: `Add ${plural(items.length, 'reference')} from “${collection}” (${library}) to the bibliography?`,
        confirmLabel: 'Yes',
        cancelLabel: 'No',
      });
      return confirmed === true ? await addItems(context, items) : '';
    },
    'acadus.zotero.openInZotero': async (argument) => {
      const view = context.hub.context;
      const item = itemsFrom(argument)[0];
      if (!view || !item) return;
      await vscode.env.openExternal(
        vscode.Uri.parse(view.ports.zotero.itemLink(item.library, item.key)),
      );
    },
    'acadus.zotero.openDoi': async (argument) => {
      const doi = itemsFrom(argument)[0]?.doi.trim();
      if (doi) await vscode.env.openExternal(vscode.Uri.parse(`https://doi.org/${doi}`));
    },
    'acadus.zotero.removeFromBibliography': async (argument) => {
      const view = context.hub.context;
      const keys = Array.isArray(argument)
        ? argument
            .map((a) => stringArgument(a, 'citeKey'))
            .filter((k): k is string => k !== undefined)
        : [stringArgument(argument, 'citeKey')].filter((k): k is string => k !== undefined);
      if (!view || keys.length === 0) return '';
      const outcomes = [];
      for (const key of keys) outcomes.push(await view.ports.bibliography.remove(key));
      context.reloadZotero('tracked');
      // An entry that was edited outside Acadus stays, and the person is told why (parity items REF-13 and ACT-74).
      const edited = outcomes.filter((o) => o.needsConflictResolution);
      if (edited.length > 0) {
        const prompts = view.workspace.platform.prompts;
        void prompts
          .notify({
            level: 'warning',
            message: 'Zotero',
            detail: edited.map((o) => o.message).join('\n'),
            actions: [{ id: 'resolve', label: 'Resolve Conflicts…' }],
          })
          .then((answer) =>
            answer === 'resolve'
              ? vscode.commands.executeCommand('acadus.zotero.resolveConflicts')
              : undefined,
          );
      }
      const failures = outcomes.filter((o) => !o.success).map((o) => o.message);
      if (failures.length > 0) return failures.join(' ');
      return outcomes.length === 1
        ? (outcomes[0]?.message ?? '')
        : `${plural(outcomes.length, 'reference')} removed.`;
    },
  };
}
