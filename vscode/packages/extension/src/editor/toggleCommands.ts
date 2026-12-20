import * as vscode from 'vscode';
import type { AcadusShell } from '../shell/AcadusShell';
import { isTexDocument } from './env';
import {
  combineToggles,
  type OffsetSelection,
  needsUrl,
  type StyleCommand,
  toggleLink,
  toggleStyle,
  type ToggleResult,
} from './toggles';

function offsetsOf(document: vscode.TextDocument, selection: vscode.Selection): OffsetSelection {
  return { start: document.offsetAt(selection.start), end: document.offsetAt(selection.end) };
}

/**
 * Apply the results of a toggle to every selection as one edit (one undo step) and put the selections where
 * the toggle says. A selection that the combination dropped keeps the position the editor gives it.
 */
async function applyToggles(
  editor: vscode.TextEditor,
  results: readonly (ToggleResult | undefined)[],
): Promise<void> {
  const combined = combineToggles(results);
  if (combined.edits.length === 0) return;
  const { document } = editor;
  const applied = await editor.edit(
    (builder) => {
      for (const edit of combined.edits) {
        builder.replace(
          new vscode.Range(document.positionAt(edit.start), document.positionAt(edit.end)),
          edit.newText,
        );
      }
    },
    { undoStopBefore: true, undoStopAfter: true },
  );
  if (!applied) return;
  editor.selections = editor.selections.map((previous, index) => {
    const next = combined.selections[index];
    return next
      ? new vscode.Selection(document.positionAt(next.start), document.positionAt(next.end))
      : previous;
  });
}

function texEditor(): vscode.TextEditor | undefined {
  const editor = vscode.window.activeTextEditor;
  return editor && isTexDocument(editor.document) ? editor : undefined;
}

/** Bold, italic and underline (MAN-29): the Kotlin algorithm for each selection. */
export async function toggleStyleCommand(command: StyleCommand): Promise<void> {
  const editor = texEditor();
  if (!editor) return;
  const text = editor.document.getText();
  await applyToggles(
    editor,
    editor.selections.map((selection) =>
      toggleStyle(text, offsetsOf(editor.document, selection), command),
    ),
  );
}

/** The link toggle (MAN-30). The URL is asked for once, and Escape leaves the text as it is. */
export async function toggleLinkCommand(shell: AcadusShell): Promise<void> {
  const editor = texEditor();
  if (!editor) return;
  const text = editor.document.getText();
  const selections = editor.selections.map((selection) => offsetsOf(editor.document, selection));
  let results = selections.map((selection) => toggleLink(text, selection, undefined));
  if (results.some(needsUrl)) {
    const url = await shell.platform.prompts.input({
      title: 'Acadus: Insert Link',
      prompt: 'Enter URL:',
      value: 'https://',
    });
    if (url === undefined) return;
    results = selections.map((selection) => toggleLink(text, selection, url));
  }
  // The text may have changed while the box was open; the offsets would then point at the wrong place.
  if (editor.document.getText() !== text) return;
  await applyToggles(
    editor,
    results.map((result) => (needsUrl(result) ? undefined : result)),
  );
}
