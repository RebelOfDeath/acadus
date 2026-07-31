package com.jetbrains.acadus.settings

import com.intellij.openapi.options.Configurable
import com.intellij.openapi.project.ProjectManager
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.ui.SkillRegistryPanel
import javax.swing.JComponent

/**
 * Settings > Tools > Acadus > Skill Registry — browse and install curated Claude Code skills for
 * the currently open project. Read-only view over [SkillRegistryPanel]: installs happen
 * immediately (writing straight to `.claude/skills/`), so there is nothing to Apply/Reset here.
 */
class AcadusSkillRegistryConfigurable : Configurable {

    private var panel: SkillRegistryPanel? = null

    override fun getDisplayName(): String = AcadusBundle.message("settings.skillRegistry.displayName")

    override fun createComponent(): JComponent {
        val project = ProjectManager.getInstance().openProjects.firstOrNull()
            ?: return javax.swing.JLabel(AcadusBundle.message("settings.skillRegistry.noProject"))
        return SkillRegistryPanel(project).also { panel = it }
    }

    override fun isModified(): Boolean = false

    override fun apply() {}

    override fun reset() {
        panel?.reload()
    }

    override fun disposeUIResources() {
        panel = null
    }
}
