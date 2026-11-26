// Quick picks that need more than `Prompts.pick`: the target picker with its Check target button, and the
// Zotero search that queries as you type. The decisions live in targets.ts and zoteroSearch.ts.
import * as vscode from 'vscode';
import type { ZoteroItem, ZoteroSearchResult } from '@acadus/core';
import {
  formatTargetCheck,
  invalidTargetsLine,
  targetCheckStatus,
  targetLabel,
  type TargetCheckResult,
  type TargetInfo,
  type TargetList,
} from './targets';
import { recordShownPick } from './shownPicks';
import { zoteroRows, type ZoteroPickItem } from './zoteroSearch';

export interface TargetPickOptions {
  producerId: string;
  list: TargetList;
  /** The target to highlight (`preselectTarget`). */
  initial: TargetInfo | undefined;
  /** Run `acadus-exp targets check` for a target name, or the default target when `undefined`. */
  check(target: string | undefined): Promise<TargetCheckResult>;
}

interface TargetItem extends vscode.QuickPickItem {
  target: TargetInfo;
}

/** Pick the target of a run. `undefined` when the user cancels, which cancels the run. */
export function pickTarget(options: TargetPickOptions): Promise<TargetInfo | undefined> {
  return new Promise((resolve) => {
    const quickPick = vscode.window.createQuickPick<TargetItem>();
    quickPick.title = `Run ${options.producerId} on a target`;
    quickPick.placeholder = invalidTargetsLine(options.list) ?? 'Choose where to run';
    quickPick.matchOnDescription = true;
    const items: TargetItem[] = options.list.targets
      .filter((t) => t.valid)
      .map((target) => ({ label: targetLabel(target), description: target.summary, target }));
    quickPick.items = items;
    const initial = items.find((item) => item.target === options.initial);
    if (initial) quickPick.activeItems = [initial];
    quickPick.buttons = [{ iconPath: new vscode.ThemeIcon('checklist'), tooltip: 'Check target' }];

    let settled = false;
    const finish = (value: TargetInfo | undefined): void => {
      if (settled) return;
      settled = true;
      quickPick.dispose();
      resolve(value);
    };
    quickPick.onDidAccept(() =>
      finish(quickPick.selectedItems[0]?.target ?? quickPick.activeItems[0]?.target),
    );
    quickPick.onDidHide(() => finish(undefined));
    quickPick.onDidTriggerButton(() => {
      const target = quickPick.activeItems[0]?.target;
      quickPick.busy = true;
      quickPick.placeholder = `Checking ${target?.name ?? 'the default target'}...`;
      void options.check(target?.name).then(
        (result) => {
          quickPick.busy = false;
          quickPick.placeholder = targetCheckStatus(result);
          // `detail` shows for modal messages only, so the lines that say what failed go in the text.
          void vscode.window.showInformationMessage(
            `Target ${result.target || target?.name || ''}: ${targetCheckStatus(result)}\n${formatTargetCheck(result)}`,
          );
        },
        (error: unknown) => {
          quickPick.busy = false;
          quickPick.placeholder = 'The check did not run.';
          void vscode.window.showErrorMessage(
            error instanceof Error ? error.message : String(error),
          );
        },
      );
    });
    quickPick.show();
    recordShownPick(quickPick.title);
  });
}

export interface ZoteroSearchOptions {
  /** Query the library. Called after the user stops typing. */
  search(query: string): Promise<ZoteroSearchResult>;
  /** Wait this long after a keystroke before searching. Default 300 ms. */
  debounceMs?: number;
}

interface ZoteroQuickItem extends vscode.QuickPickItem {
  entry: ZoteroPickItem;
}

/** Search the Zotero library as you type and pick items. `undefined` when dismissed; the picked items on accept. */
export function searchZotero(options: ZoteroSearchOptions): Promise<ZoteroItem[] | undefined> {
  return new Promise((resolve) => {
    const quickPick = vscode.window.createQuickPick<ZoteroQuickItem>();
    quickPick.title = 'Zotero Library';
    quickPick.placeholder = 'Search by title, author or year';
    quickPick.canSelectMany = true;
    quickPick.matchOnDescription = true;
    quickPick.matchOnDetail = true;
    let ticket = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const finish = (value: ZoteroItem[] | undefined): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      quickPick.dispose();
      resolve(value);
    };

    const run = (query: string): void => {
      const mine = ++ticket;
      if (query.trim() === '') {
        quickPick.items = [];
        quickPick.busy = false;
        return;
      }
      quickPick.busy = true;
      options.search(query).then(
        (result) => {
          if (mine !== ticket || settled) return;
          const { rows, message } = zoteroRows(result);
          const kept = quickPick.selectedItems;
          const items: ZoteroQuickItem[] = rows.map((entry) => ({
            label: entry.label,
            description: entry.description,
            detail: entry.detail,
            // The results are the server's filter; the quick pick must not filter them again.
            alwaysShow: true,
            entry,
          }));
          quickPick.items = items;
          quickPick.selectedItems = items.filter((item) =>
            kept.some((k) => k.entry.key === item.entry.key),
          );
          quickPick.busy = false;
          quickPick.placeholder = message ?? 'Search by title, author or year';
        },
        (error: unknown) => {
          if (mine !== ticket || settled) return;
          quickPick.busy = false;
          quickPick.placeholder = error instanceof Error ? error.message : String(error);
        },
      );
    };

    quickPick.onDidChangeValue((value) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => run(value), options.debounceMs ?? 300);
    });
    quickPick.onDidAccept(() => finish(quickPick.selectedItems.map((item) => item.entry.item)));
    quickPick.onDidHide(() => finish(undefined));
    quickPick.show();
  });
}
