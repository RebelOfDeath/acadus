package com.jetbrains.acadus.actions

import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.util.TextRange

/**
 * Base for LaTeX editor shortcuts that wrap the current selection in a single-argument
 * command (`\textbf{}`, `\textit{}`, `\underline{}`, ...). Running the action again on a
 * selection already wrapped in that exact command unwraps it, so the shortcut toggles.
 */
abstract class LatexInlineStyleAction(private val command: String, text: String) : AnAction(text) {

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
        val prefix = "\\$command{"
        val suffix = "}"

        val hasSelection = selectionModel.hasSelection()
        val start = if (hasSelection) selectionModel.selectionStart else editor.caretModel.offset
        val end = if (hasSelection) selectionModel.selectionEnd else editor.caretModel.offset
        val selectedText = document.getText(TextRange(start, end))

        // Selection spans the whole macro invocation, e.g. the user selected `\textbf{word}`.
        if (hasSelection && selectedText.startsWith(prefix) && selectedText.endsWith(suffix) &&
            selectedText.length >= prefix.length + suffix.length
        ) {
            val inner = selectedText.substring(prefix.length, selectedText.length - suffix.length)
            WriteCommandAction.runWriteCommandAction(project) {
                document.replaceString(start, end, inner)
            }
            selectionModel.setSelection(start, start + inner.length)
            return
        }

        // Selection or caret sits inside an existing `\command{...}` argument — unwrap it,
        // regardless of exactly where inside the argument the selection/caret is, so
        // re-running the shortcut on already-wrapped text never nests another wrap.
        val enclosing = findEnclosingWrap(document.charsSequence, start, end, prefix)
        if (enclosing != null) {
            val prefixStart = enclosing.first
            val closeIndex = enclosing.last
            WriteCommandAction.runWriteCommandAction(project) {
                document.deleteString(closeIndex, closeIndex + 1)
                document.deleteString(prefixStart, prefixStart + prefix.length)
            }
            if (hasSelection) {
                selectionModel.setSelection(start - prefix.length, end - prefix.length)
            } else {
                editor.caretModel.moveToOffset(start - prefix.length)
            }
            return
        }

        if (!hasSelection) {
            WriteCommandAction.runWriteCommandAction(project) {
                document.insertString(start, prefix + suffix)
            }
            editor.caretModel.moveToOffset(start + prefix.length)
            return
        }

        WriteCommandAction.runWriteCommandAction(project) {
            document.replaceString(start, end, prefix + selectedText + suffix)
        }
        selectionModel.setSelection(start + prefix.length, start + prefix.length + selectedText.length)
    }

    /**
     * Finds the nearest `\command{...}` group directly enclosing [start], whose balanced
     * closing brace is at or after [end], i.e. a wrap that fully contains [start, end].
     * Returns the range from the start of `\command{` through its matching `}`, or null.
     */
    private fun findEnclosingWrap(text: CharSequence, start: Int, end: Int, prefix: String): IntRange? {
        val openBrace = findEnclosingOpenBrace(text, start) ?: return null
        val prefixStart = openBrace - prefix.length + 1
        if (prefixStart < 0 || text.subSequence(prefixStart, openBrace + 1).toString() != prefix) return null
        val close = findMatchingBrace(text, openBrace) ?: return null
        return if (close >= end) prefixStart..close else null
    }
}

class BoldToggleAction : LatexInlineStyleAction("textbf", "Acadus: Toggle Bold")

class ItalicToggleAction : LatexInlineStyleAction("textit", "Acadus: Toggle Italic")

class UnderlineToggleAction : LatexInlineStyleAction("underline", "Acadus: Toggle Underline")
