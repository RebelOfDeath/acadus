package com.jetbrains.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import java.awt.Dimension
import javax.swing.JComponent

/** Quick-access entry point for the Skill Registry from the Acadus action menu / Tools menu. */
class SkillRegistryDialog(project: Project) : DialogWrapper(project, true) {

    private val panel = SkillRegistryPanel(project)

    init {
        title = "Acadus: Skill Registry"
        setOKButtonText("Close")
        isModal = false
        init()
    }

    override fun createCenterPanel(): JComponent = panel.apply { preferredSize = Dimension(720, 420) }

    override fun createActions() = arrayOf(okAction)
}
