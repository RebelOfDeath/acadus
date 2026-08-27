package com.jetbrains.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.components.service
import com.intellij.openapi.ui.popup.JBPopupFactory
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.model.ArtifactKind

/**
 * A3: LaTeX editor action — inserts an Acadus figure anchor comment above the
 * current `\includegraphics{...}` line.
 */
class BindFigureAction : AnAction("Acadus: Bind as Figure", "", AllIcons.Actions.Attach) {

    private val INCLUDEGRAPHICS_LINE = Regex("""\\includegraphics(\[.*?])?\{.*?}""")

    override fun update(e: AnActionEvent) {
        val editor = e.getData(CommonDataKeys.EDITOR)
        val file = e.getData(CommonDataKeys.VIRTUAL_FILE)
        if (editor == null || file == null) { e.presentation.isEnabledAndVisible = false; return }
        if (file.extension?.lowercase() != "tex") { e.presentation.isEnabledAndVisible = false; return }

        val doc = editor.document
        val line = doc.getLineNumber(editor.caretModel.offset)
        val lineText = doc.getText(
            com.intellij.openapi.util.TextRange(doc.getLineStartOffset(line), doc.getLineEndOffset(line))
        )
        e.presentation.isEnabledAndVisible = INCLUDEGRAPHICS_LINE.containsMatchIn(lineText)
    }

    override fun getActionUpdateThread() = com.intellij.openapi.actionSystem.ActionUpdateThread.BGT

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val editor = e.getData(CommonDataKeys.EDITOR) ?: return

        val graphService = project.service<ProvenanceGraphService>()
        val figureArtifacts = graphService.graph().producers
            .flatMap { it.artifacts }
            .filter { it.kind == ArtifactKind.FIGURE }

        if (figureArtifacts.isEmpty()) {
            com.intellij.openapi.ui.Messages.showInfoMessage(
                project, "No figure artifacts declared. Use Alt+Enter on a Python call to declare one first.", "Acadus"
            )
            return
        }

        val items = figureArtifacts.map { "${it.id} (${it.path})" }
        JBPopupFactory.getInstance()
            .createPopupChooserBuilder(items)
            .setTitle("Bind Image to Figure Artifact")
            .setItemChosenCallback { chosen ->
                val artifact = figureArtifacts[items.indexOf(chosen)]
                val doc = editor.document
                val line = doc.getLineNumber(editor.caretModel.offset)
                val lineStart = doc.getLineStartOffset(line)
                val anchor = "% acadus:figure id=${artifact.id}\n"
                WriteCommandAction.runWriteCommandAction(project) {
                    doc.insertString(lineStart, anchor)
                }
                com.intellij.openapi.fileEditor.FileDocumentManager.getInstance().saveDocument(doc)
            }
            .createPopup()
            .showInBestPositionFor(editor)
    }
}
