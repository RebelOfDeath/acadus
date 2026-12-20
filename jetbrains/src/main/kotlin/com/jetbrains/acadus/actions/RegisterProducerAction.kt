package com.jetbrains.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.psi.PsiManager
import com.jetbrains.acadus.engine.ManifestWriteService
import com.jetbrains.acadus.engine.PythonArtifactHeuristics
import com.jetbrains.acadus.model.Producer
import com.jetbrains.acadus.ui.RegisterProducerDialog
import com.jetbrains.python.psi.PyFile

/**
 * Project View right-click: Acadus > Register as Producer (A2).
 * Scans the selected .py file for artifact-producing calls and lets the user pick which to declare.
 */
class RegisterProducerAction : AnAction("Register as Producer", "", AllIcons.General.Add) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val vf = e.getData(CommonDataKeys.VIRTUAL_FILE)
        e.presentation.isEnabledAndVisible = vf != null && !vf.isDirectory && vf.extension == "py"
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val vf = e.getData(CommonDataKeys.VIRTUAL_FILE) ?: return

        val scriptPath = project.basePath?.let { base ->
            if (vf.path.startsWith(base)) vf.path.removePrefix(base).removePrefix("/") else vf.path
        } ?: vf.path

        // Scan the file for candidates inside a read action.
        val candidates = ReadAction.compute<_, Throwable> {
            val pyFile = PsiManager.getInstance(project).findFile(vf) as? PyFile ?: return@compute emptyList()
            PythonArtifactHeuristics.candidatesInFile(pyFile)
        }

        if (candidates.isEmpty()) {
            com.intellij.openapi.ui.Messages.showInfoMessage(
                project,
                "No artifact-producing calls detected in $scriptPath.\n\nAcadus looks for savefig, to_csv, json.dump, etc.",
                "Acadus: Register as Producer"
            )
            return
        }

        val dialog = RegisterProducerDialog(project, scriptPath, candidates)
        if (!dialog.showAndGet()) return

        val selected = dialog.selectedArtifacts()
        if (selected.isEmpty()) return

        val producer = Producer(
            id = dialog.producerId.trim(),
            script = scriptPath,
            artifacts = selected
        )

        val outcome = try {
            project.service<ManifestWriteService>().registerProducer(producer)
        } catch (e: ManifestWriteService.ManifestUnreadableException) {
            com.intellij.openapi.ui.Messages.showErrorDialog(project, e.message, "Acadus: Producer Not Registered")
            return
        }

        val notes = outcome.problems.joinToString("") { "\n\n$it" }
        com.intellij.openapi.ui.Messages.showInfoMessage(
            project,
            "Producer '${outcome.producerId}' with ${selected.size} artifact(s) added to manifest.$notes",
            "Acadus: Producer Registered"
        )
    }
}
