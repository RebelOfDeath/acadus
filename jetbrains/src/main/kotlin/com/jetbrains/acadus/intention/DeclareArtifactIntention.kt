package com.jetbrains.acadus.intention

import com.intellij.codeInsight.intention.PsiElementBaseIntentionAction
import com.intellij.openapi.ide.CopyPasteManager
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.project.Project
import com.intellij.psi.PsiElement
import com.jetbrains.acadus.engine.ManifestWriteService
import com.jetbrains.acadus.engine.PythonArtifactHeuristics
import com.jetbrains.acadus.model.ArtifactKind
import com.jetbrains.acadus.ui.DeclareArtifactDialog
import java.awt.datatransfer.StringSelection

/**
 * Alt+Enter intention on a Python call that produces a file artifact (A1).
 * Detected by name-based heuristics — no index resolution, Dumb-mode safe.
 */
class DeclareArtifactIntention : PsiElementBaseIntentionAction() {

    override fun getText() = "Acadus: Declare as artifact"
    override fun getFamilyName() = "Acadus"
    override fun startInWriteAction() = false

    override fun isAvailable(project: Project, editor: Editor?, element: PsiElement): Boolean {
        if (element.containingFile?.virtualFile?.extension != "py") return false
        return PythonArtifactHeuristics.candidateAt(element) != null
    }

    override fun invoke(project: Project, editor: Editor?, element: PsiElement) {
        val candidate = PythonArtifactHeuristics.candidateAt(element) ?: return
        val scriptPath = element.containingFile?.virtualFile?.let { vf ->
            val base = project.basePath ?: ""
            if (vf.path.startsWith(base)) vf.path.removePrefix(base).removePrefix("/") else vf.path
        } ?: return

        val dialog = DeclareArtifactDialog(project, candidate, scriptPath)
        if (!dialog.showAndGet()) return

        val writeService = project.service<ManifestWriteService>()
        val outcome = try {
            writeService.declareArtifact(
                script = scriptPath,
                producerId = dialog.producerId.trim().ifBlank { null },
                artifact = dialog.toArtifactDecl(),
                extraInputs = dialog.extraInputList()
            )
        } catch (e: ManifestWriteService.ManifestUnreadableException) {
            com.intellij.openapi.ui.Messages.showErrorDialog(project, e.message, "Acadus: Artifact Not Declared")
            return
        }

        // Copy a manuscript anchor skeleton to the clipboard, using the id actually written
        // (it gets a _2 suffix on a collision).
        val anchor = buildAnchor(dialog.toArtifactDecl().copy(id = outcome.artifactId))
        CopyPasteManager.getInstance().setContents(StringSelection(anchor))

        val notes = outcome.problems.joinToString("") { "\n\n$it" }
        ApplicationManager.getApplication().invokeLater {
            com.intellij.openapi.ui.Messages.showInfoMessage(
                project,
                "Artifact '${outcome.artifactId}' declared in manifest.$notes\n\nAnchor snippet copied to clipboard:\n$anchor",
                "Acadus: Artifact Declared"
            )
        }
    }

    private fun buildAnchor(artifact: com.jetbrains.acadus.model.ArtifactDecl): String =
        when (artifact.kind) {
            ArtifactKind.FIGURE ->
                "% acadus:figure id=${artifact.id}\n\\includegraphics{${artifact.path}}"
            ArtifactKind.VALUE ->
                "\\acadusvalue{${artifact.id}}"
        }
}
