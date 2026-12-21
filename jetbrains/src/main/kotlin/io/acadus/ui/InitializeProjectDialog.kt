package io.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.dsl.builder.*
import io.acadus.AcadusBundle
import io.acadus.engine.PaperTemplate
import io.acadus.engine.ProjectScaffolder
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

    override fun getHelpId(): String = io.acadus.settings.AcadusWebHelpProvider.TOPIC_INITIALIZE

    init {
        title = AcadusBundle.message("initialize.title")
        setOKButtonText(AcadusBundle.message("initialize.ok"))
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
        row { checkBox("Create example producer script").bindSelected(::createExampleProducer).onChanged { createExampleProducer = it.isSelected; updatePreview() } }
        row { checkBox("Initialize git if absent").bindSelected(::initGit).onChanged { initGit = it.isSelected; updatePreview() } }
        row { checkBox("Add acadus-exp to requirements.txt").bindSelected(::appendRequirements).onChanged { appendRequirements = it.isSelected; updatePreview() } }
        row { checkBox("Gitignore results/ and figures/ (not recommended, see help)").bindSelected(::gitignoreArtifacts).onChanged { gitignoreArtifacts = it.isSelected; updatePreview() }
            .comment("Committing produced artifacts preserves the provenance commit hash.")
        }
        row { checkBox("Connect to Overleaf").bindSelected(::connectOverleaf)
            .comment("Keep the manuscript root in sync with an Overleaf project's git remote.")
        }
        row { label("Files that will be created or skipped:") }
        row { cell(JBScrollPane(previewArea)).align(AlignX.FILL) }
    }.also { it.preferredSize = Dimension(580, 450) }

    /**
     * The dry run happens in an empty folder, so it reports every file as new; sort its paths by
     * what the real project already has, the way the real run will treat them.
     */
    private fun previewText(paths: List<String>): String {
        val create = mutableListOf<String>()
        val extend = mutableListOf<String>()
        val keep = mutableListOf<String>()
        for (entry in paths.distinct()) {
            val appended = entry.endsWith(" (appended)")
            val path = entry.removeSuffix(" (appended)")
            val exists = java.io.File(baseDir, path.removeSuffix("/")).exists()
            when {
                !exists -> if (path !in create) create += path
                appended -> extend += path
                else -> keep += path
            }
        }
        return buildString {
            if (create.isNotEmpty()) { appendLine("Will create:"); create.forEach { appendLine("  + $it") } }
            if (extend.isNotEmpty()) { appendLine("Will add a section to:"); extend.forEach { appendLine("  ~ $it") } }
            if (keep.isNotEmpty()) { appendLine("Already there, left as it is:"); keep.forEach { appendLine("  = $it") } }
        }.trimEnd()
    }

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
        previewArea.text = if (dryRun != null) previewText(dryRun.created + dryRun.skipped) else "Preview unavailable"
    }
}
