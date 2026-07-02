package com.jetbrains.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.dsl.builder.*
import com.jetbrains.acadus.engine.ArtifactCandidate
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import javax.swing.JComponent

/**
 * Dialog for declaring a single artifact from a Python call site (A1).
 */
class DeclareArtifactDialog(
    project: Project,
    candidate: ArtifactCandidate,
    scriptPath: String
) : DialogWrapper(project, true) {

    var producerId: String = scriptPath.substringAfterLast('/').removeSuffix(".py")
    var artifactId: String = candidate.suggestedId
    var kind: ArtifactKind = candidate.kind
    var path: String = candidate.path
    var selector: String = ""
    var format: String = ""
    var extraInputs: String = ""

    override fun getHelpId(): String = com.jetbrains.acadus.settings.AcadusWebHelpProvider.TOPIC_DECLARE_ARTIFACT

    init {
        title = "Acadus: Declare Artifact"
        init()
    }

    override fun createCenterPanel(): JComponent = panel {
        row("Producer id") { textField().bindText(::producerId) }
        row("Artifact id") { textField().bindText(::artifactId) }
        row("Kind") {
            comboBox(ArtifactKind.entries).bindItem(::kind.toNullableProperty())
        }
        row("Output path") { textField().bindText(::path) }
        row("Selector") {
            textField().bindText(::selector)
                .comment("JSON path, e.g. $.accuracy — leave blank for figure artifacts")
        }
        row("Format") {
            textField().bindText(::format)
                .comment("Python format spec, e.g. .2% — leave blank for figures")
        }
        row("Extra inputs") {
            textField().bindText(::extraInputs)
                .comment("Comma-separated project-relative paths beyond the script itself")
        }
    }

    fun toArtifactDecl(): ArtifactDecl = ArtifactDecl(
        id = artifactId.trim(),
        kind = kind,
        path = path.trim(),
        selector = selector.trim().ifBlank { null },
        format = format.trim().ifBlank { null }
    )

    fun extraInputList(): List<String> =
        extraInputs.split(',').map { it.trim() }.filter { it.isNotBlank() }
}
