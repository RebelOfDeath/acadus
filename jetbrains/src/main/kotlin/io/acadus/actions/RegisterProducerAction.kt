package io.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import io.acadus.engine.ManifestWriteService
import io.acadus.engine.ScriptLanguage
import io.acadus.engine.ScriptOutputs
import io.acadus.model.Producer
import io.acadus.ui.RegisterProducerDialog

/**
 * Project View right-click: Acadus > Register as Producer (A2).
 * Scans the selected script (Python, R, Julia, MATLAB or Octave, Stata) for artifact-producing calls and lets
 * the user pick which to declare. Needs no Python plugin for the languages other than Python.
 */
class RegisterProducerAction : AnAction("Register as Producer", "", AllIcons.General.Add) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val vf = e.getData(CommonDataKeys.VIRTUAL_FILE)
        val language = if (vf == null || vf.isDirectory) null else ScriptLanguage.forExtension(vf.extension)
        // Python needs the Python plugin to be read; without it the other languages still work.
        e.presentation.isEnabledAndVisible = language != null && (language != ScriptLanguage.PYTHON || ScriptOutputs.supports(language))
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val vf = e.getData(CommonDataKeys.VIRTUAL_FILE) ?: return

        val scriptPath = project.basePath?.let { base ->
            if (vf.path.startsWith(base)) vf.path.removePrefix(base).removePrefix("/") else vf.path
        } ?: vf.path

        // Scan the file for candidates inside a read action.
        val candidates = ScriptOutputs.detect(project, vf)

        if (candidates.isEmpty()) {
            com.intellij.openapi.ui.Messages.showInfoMessage(
                project,
                "No artifact-producing calls detected in $scriptPath.\n\n" + ScriptOutputs.languageOf(project, vf).hintForNone(),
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

private fun ScriptLanguage?.hintForNone(): String = when (this) {
    ScriptLanguage.R -> "Acadus looks for ggsave, pdf, png, svg, write.csv, write_csv, write_json and writeLines with a file name in quotes."
    ScriptLanguage.JULIA -> "Acadus looks for savefig, save, CSV.write, JSON.print, JSON3.write and open(path, \"w\") with a file name in quotes."
    ScriptLanguage.MATLAB, ScriptLanguage.OCTAVE -> "Acadus looks for saveas, exportgraphics, print, writetable, writematrix and fopen(path, 'w') with a file name in quotes."
    ScriptLanguage.STATA -> "Acadus looks for graph export, export delimited using, outsheet using, esttab using and putexcel set."
    else -> "Acadus looks for savefig, to_csv, json.dump, etc."
}
