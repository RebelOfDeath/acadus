package com.jetbrains.acadus.actions

import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.util.TextRange

/**
 * LaTeX editor shortcut that wraps the current selection in `\href{url}{text}`. Running it
 * again on a selection already wrapped in `\href{...}{...}` unwraps it back to plain text,
 * dropping the URL, so the shortcut toggles like the other style actions.
 */
class LinkToggleAction : AnAction("Acadus: Toggle Link") {

    private val HREF_PREFIX = Regex("""\\href\{[^{}]*}\{$""")
    private val HREF_WHOLE = Regex("""^\\href\{[^{}]*}\{(.*)}$""", RegexOption.DOT_MATCHES_ALL)
    private val LOOKBACK = 2000

    override fun update(e: AnActionEvent) {
        val editor = e.getData(CommonDataKeys.EDITOR)
        val file = e.getData(CommonDataKeys.VIRTUAL_FILE)
        e.presentation.isEnabledAndVisible =
            editor != null && file != null && file.extension?.lowercase() == "tex"
    }

    override fun getActionUpdateThread() = com.intellij.openapi.actionSystem.ActionUpdateThread.BGT

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val editor = e.getData(CommonDataKeys.EDITOR) ?: return
        val document = editor.document
        val selectionModel = editor.selectionModel

        val hasSelection = selectionModel.hasSelection()
        val start = if (hasSelection) selectionModel.selectionStart else editor.caretModel.offset
        val end = if (hasSelection) selectionModel.selectionEnd else editor.caretModel.offset
        val selectedText = document.getText(TextRange(start, end))

        // Selection spans the whole macro invocation, e.g. `\href{https://x}{label}`.
        if (hasSelection) {
            val wholeMatch = HREF_WHOLE.matchEntire(selectedText)
            if (wholeMatch != null) {
                val inner = wholeMatch.groupValues[1]
                WriteCommandAction.runWriteCommandAction(project) {
                    document.replaceString(start, end, inner)
                }
                selectionModel.setSelection(start, start + inner.length)
                return
            }
        }

        // Selection or caret sits inside an existing `\href{url}{...}` text argument —
        // unwrap it (dropping the URL), regardless of exactly where inside the argument the
        // selection/caret is, so re-running the shortcut on an already-linked span never nests.
        val enclosing = findEnclosingLink(document.charsSequence, start, end)
        if (enclosing != null) {
            WriteCommandAction.runWriteCommandAction(project) {
                document.deleteString(enclosing.close, enclosing.close + 1)
                document.deleteString(enclosing.prefixStart, enclosing.openBrace + 1)
            }
            val shift = enclosing.openBrace + 1 - enclosing.prefixStart
            if (hasSelection) {
                selectionModel.setSelection(start - shift, end - shift)
            } else {
                editor.caretModel.moveToOffset(start - shift)
            }
            return
        }

        val url = Messages.showInputDialog(project, "Enter URL:", "Acadus: Insert Link", null, "https://", null)
            ?: return

        if (!hasSelection) {
            val insertion = "\\href{$url}{}"
            WriteCommandAction.runWriteCommandAction(project) {
                document.insertString(start, insertion)
            }
            editor.caretModel.moveToOffset(start + insertion.length - 1)
            return
        }

        WriteCommandAction.runWriteCommandAction(project) {
            document.replaceString(start, end, "\\href{$url}{$selectedText}")
        }
        val newStart = start + "\\href{$url}{".length
        selectionModel.setSelection(newStart, newStart + selectedText.length)
    }

    private data class HrefWrap(val prefixStart: Int, val openBrace: Int, val close: Int)

    /**
     * Finds the `\href{url}{...}` text-argument group directly enclosing [start], whose
     * balanced closing brace is at or after [end], i.e. a link that fully contains
     * [start, end].
     */
    private fun findEnclosingLink(text: CharSequence, start: Int, end: Int): HrefWrap? {
        val openBrace = findEnclosingOpenBrace(text, start) ?: return null
        val lookbackStart = maxOf(0, openBrace + 1 - LOOKBACK)
        val window = text.subSequence(lookbackStart, openBrace + 1)
        val prefixMatch = HREF_PREFIX.find(window) ?: return null
        val prefixStart = lookbackStart + prefixMatch.range.first
        val close = findMatchingBrace(text, openBrace) ?: return null
        return if (close >= end) HrefWrap(prefixStart, openBrace, close) else null
    }
}
