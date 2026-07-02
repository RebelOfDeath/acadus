package com.jetbrains.acadus.newproject

import com.intellij.openapi.components.service
import com.intellij.openapi.module.Module
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.platform.DirectoryProjectGeneratorBase
import com.intellij.ui.dsl.builder.*
import com.jetbrains.acadus.engine.ProjectScaffolder
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.settings.AcadusProjectSettings
import java.io.File
import javax.swing.Icon
import javax.swing.JComponent

/**
 * W1: New Project wizard entry — "Acadus Research Project".
 *
 * Registered via the `directoryProjectGenerator` extension point.
 * After scaffolding, triggers `ProvenanceGraphService.rebuild()`.
 */
class AcadusProjectGenerator : DirectoryProjectGeneratorBase<AcadusProjectGenerator.Settings>() {

    data class Settings(
        var manuscriptFormat: ProjectScaffolder.Format = ProjectScaffolder.Format.MARKDOWN,
        var createExampleProducer: Boolean = true,
        var initGit: Boolean = true,
        var appendRequirements: Boolean = true
    )

    override fun getName() = "Acadus Research Project"
    override fun getLogo(): Icon? = null  // no custom icon for now

    override fun createPeer(): com.intellij.platform.GeneratorPeerImpl<Settings> {
        val settings = Settings()
        val panel = panel {
            row("Manuscript format") {
                comboBox(ProjectScaffolder.Format.entries)
                    .bindItem(settings::manuscriptFormat.toNullableProperty())
            }
            row { checkBox("Create example producer script").bindSelected(settings::createExampleProducer) }
            row { checkBox("Initialize git").bindSelected(settings::initGit) }
            row { checkBox("Add acadus-provenance to requirements.txt").bindSelected(settings::appendRequirements) }
        }
        return com.intellij.platform.GeneratorPeerImpl(settings, panel)
    }

    override fun generateProject(project: Project, baseDir: VirtualFile, settings: Settings, module: Module) {
        val opts = ProjectScaffolder.ScaffoldOptions(
            manuscriptFormat = settings.manuscriptFormat,
            createExampleProducer = settings.createExampleProducer,
            initGitIfAbsent = settings.initGit,
            appendRequirements = settings.appendRequirements
        )
        ProjectScaffolder.scaffold(File(baseDir.path), "paper", opts)

        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.manuscriptRoot = "paper/"

        project.service<ProvenanceGraphService>().rebuild()
    }
}
