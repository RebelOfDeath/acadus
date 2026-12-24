package io.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextField
import com.intellij.ui.dsl.builder.*
import io.acadus.AcadusBundle
import io.acadus.engine.PaperTemplate
import io.acadus.engine.ProjectScaffolder
import io.acadus.engine.setup.FoundManuscript
import java.awt.Dimension
import javax.swing.JComponent
import javax.swing.JTextArea

class InitializeProjectDialog(
    project: Project,
    private val baseDir: java.io.File,
    /** The manuscript that is already in the project. The dialog offers it first. */
    private val found: FoundManuscript? = null
) : DialogWrapper(project, true) {

    var manuscriptRoot: String = found?.root ?: DEFAULT_ROOT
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

    /** What the project starts from: the manuscript that is here (null), or a new one from a template. */
    private class Start(val template: PaperTemplate?, private val label: String) {
        override fun toString(): String = label
    }

    private val starts: List<Start> =
        listOfNotNull(found?.let { Start(null, AcadusBundle.message("initialize.found", it.document)) }) +
            PaperTemplate.entries.map { Start(it, it.displayName) }

    private lateinit var rootField: JBTextField

    /** Applies the one question of the dialog. A new manuscript goes into the usual folder. */
    private fun choose(start: Start) {
        paperTemplate = start.template ?: PaperTemplate.PLAIN
        if (found != null) {
            if (start.template == null) rootField.text = found.root
            else if (rootField.text == found.root) rootField.text = DEFAULT_ROOT
        }
        updatePreview()
    }

    override fun createCenterPanel(): JComponent = panel {
        row(AcadusBundle.message("initialize.startFrom")) {
            comboBox(starts).applyToComponent { selectedItem = starts.first() }.onChanged { box -> (box.selectedItem as? Start)?.let(::choose) }
        }
        // What nobody has to look at: folded until asked for.
        collapsibleGroup(AcadusBundle.message("initialize.more")) {
            row(AcadusBundle.message("initialize.manuscriptFolder")) {
                rootField = textField().bindText(::manuscriptRoot).onChanged { field ->
                    manuscriptRoot = field.text
                    updatePreview()
                }.component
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
            ProjectScaffolder.dryRun(baseDir, manuscriptRoot.ifBlank { DEFAULT_ROOT }, opts)
        }.getOrNull()
        previewArea.text = if (dryRun != null) previewText(dryRun.created + dryRun.skipped) else "Preview unavailable"
    }

    private companion object {
        const val DEFAULT_ROOT = "paper"
    }
}
