import * as vscode from 'vscode';
import {
  FRESHNESS_LOOK,
  type FreshnessState,
  type FreshnessTone,
} from '@acadus/webview-ui/protocol';

const TONE_COLORS: Readonly<Record<FreshnessTone, string>> = {
  passed: 'testing.iconPassed',
  failed: 'testing.iconFailed',
  warning: 'list.warningForeground',
  info: 'editorInfo.foreground',
  skipped: 'descriptionForeground',
};

/** The tree icon of a freshness state: the codicon of the badge in the colour of its tone. */
export function freshnessIcon(state: FreshnessState): vscode.ThemeIcon {
  const look = FRESHNESS_LOOK[state];
  return new vscode.ThemeIcon(look.icon, new vscode.ThemeColor(TONE_COLORS[look.tone]));
}

export function severityIcon(severity: 'error' | 'warning' | 'information'): vscode.ThemeIcon {
  switch (severity) {
    case 'error':
      return new vscode.ThemeIcon('error', new vscode.ThemeColor('list.errorForeground'));
    case 'warning':
      return new vscode.ThemeIcon('warning', new vscode.ThemeColor('list.warningForeground'));
    case 'information':
      return new vscode.ThemeIcon('info', new vscode.ThemeColor('editorInfo.foreground'));
  }
}
