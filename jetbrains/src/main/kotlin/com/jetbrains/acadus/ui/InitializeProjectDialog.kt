package com.jetbrains.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.dsl.builder.*
import com.jetbrains.acadus.engine.PaperTemplate
import com.jetbrains.acadus.engine.ProjectScaffolder
import java.awt.Dimension
import javax.swing.JComponent
import javax.swing.JTextArea

class InitializeProjectDialog(
    project: Project,
    private val baseDir: java.io.File
) : DialogWrapper(project, true) {

    var manuscriptRoot: String = "paper"
    var paperTemplate: PaperTemplate = PaperTemplate.PLAIN
    var createExampleProducer: Boolean = false
    var initGit: Boolean = false
    var appendRequirements: Boolean = true
    var gitignoreArtifacts: Boolean = false
    var connectOverleaf: Boolean = false

    private val previewArea = JTextArea(10, 50).apply {
        isEditable = false
        font = java.awt.Font(java.awt.Font.MONOSPACED, java.awt.Font.PLAIN, 12)
    }

    override fun getHelpId(): String = com.jetbrains.acadus.settings.AcadusWebHelpProvider.TOPIC_INITIALIZE

    init {
        title = "Acadus: Initialize Research Project"
        init()
        updatePreview()
    }

    override fun createCenterPanel(): JComponent = panel {
        row("Manuscript root") {
            textField().bindText(::manuscriptRoot).onChanged { field ->
                manuscriptRoot = field.text
            }
        }
        row("Paper template") {
            comboBox(PaperTemplate.entries).bindItem(::paperTemplate.toNullableProperty())
                .onChanged { paperTemplate = it.item ?: PaperTemplate.PLAIN; updatePreview() }
                .comment("Bundled venue templates come with their own style-adherence skill and CLAUDE.md guidance.")
        }
        row { checkBox("Create example producer script").bindSelected(::createExampleProducer) }
        row { checkBox("Initialize git if absent").bindSelected(::initGit) }
        row { checkBox("Append acadus-provenance to requirements.txt").bindSelected(::appendRequirements) }
        row { checkBox("Gitignore results/ and figures/ (not recommended, see help)").bindSelected(::gitignoreArtifacts)
            .comment("Committing produced artifacts preserves the provenance commit hash.")
        }
        row { checkBox("Connect to Overleaf").bindSelected(::connectOverleaf)
            .comment("Keep the manuscript root in sync with an Overleaf project's git remote.")
        }
        row { label("Files that will be created or skipped:") }
        row { cell(JBScrollPane(previewArea)).align(AlignX.FILL) }
    }.also { it.preferredSize = Dimension(580, 450) }

    private fun updatePreview() {
        val opts = ProjectScaffolder.ScaffoldOptions(
            createExampleProducer, initGit, appendRequirements, gitignoreArtifacts, paperTemplate.id
        )
        val dryRun = runCatching {
            // Dry run against a temp dir to show preview without touching the real project.
            val tmp = kotlin.io.path.createTempDirectory().toFile()
            val result = ProjectScaffolder.scaffold(tmp, manuscriptRoot.ifBlank { "paper" }, opts)
            tmp.deleteRecursively()
            result
        }.getOrNull()
        previewArea.text = if (dryRun != null) {
            buildString {
                if (dryRun.created.isNotEmpty()) {
                    appendLine("Will create:")
                    dryRun.created.forEach { appendLine("  + $it") }
                }
                if (dryRun.skipped.isNotEmpty()) {
                    appendLine("Already exists (will skip):")
                    dryRun.skipped.forEach { appendLine("  ~ $it") }
                }
            }
        } else "Preview unavailable"
    }
}
