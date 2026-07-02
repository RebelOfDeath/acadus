package com.jetbrains.acadus.actions

import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.components.service
import com.intellij.openapi.ui.popup.JBPopupFactory
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.model.ArtifactKind

/**
 * A3: Markdown editor action — wraps the selection in an Acadus value anchor pair.
 * Shows a chooser of known VALUE artifacts; selecting one wraps the selection.
 */
class BindValueAction : AnAction("Acadus: Bind as Value") {

    override fun update(e: AnActionEvent) {
        val editor = e.getData(CommonDataKeys.EDITOR)
        val file = e.getData(CommonDataKeys.PSI_FILE)
        e.presentation.isEnabledAndVisible =
            editor != null && editor.selectionModel.hasSelection() &&
                file?.virtualFile?.extension?.lowercase().let { it == "md" || it == "qmd" }
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val editor = e.getData(CommonDataKeys.EDITOR) ?: return

        val graphService = project.service<ProvenanceGraphService>()
        val valueArtifacts = graphService.graph().producers
            .flatMap { it.artifacts }
            .filter { it.kind == ArtifactKind.VALUE }

        if (valueArtifacts.isEmpty()) {
            com.intellij.openapi.ui.Messages.showInfoMessage(
                project, "No value artifacts declared. Use Alt+Enter on a Python call to declare one first.", "Acadus"
            )
            return
        }

        val items = valueArtifacts.map { "${it.id} (${it.path})" }
        JBPopupFactory.getInstance()
            .createPopupChooserBuilder(items)
            .setTitle("Bind Selection to Value Artifact")
            .setItemChosenCallback { chosen ->
                val artifact = valueArtifacts[items.indexOf(chosen)]
                val selectionStart = editor.selectionModel.selectionStart
                val selectionEnd = editor.selectionModel.selectionEnd
                val selectedText = editor.selectionModel.selectedText ?: return@setItemChosenCallback
                val wrapped = "<!--acadus:value id=${artifact.id}-->$selectedText<!--/acadus:value-->"
                WriteCommandAction.runWriteCommandAction(project) {
                    editor.document.replaceString(selectionStart, selectionEnd, wrapped)
                }
                com.intellij.openapi.fileEditor.FileDocumentManager.getInstance()
                    .saveDocument(editor.document)
            }
            .createPopup()
            .showInBestPositionFor(editor)
    }
}
