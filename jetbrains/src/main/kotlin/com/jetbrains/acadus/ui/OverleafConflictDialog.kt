package com.jetbrains.acadus.ui

import com.intellij.diff.DiffContentFactory
import com.intellij.diff.DiffManager
import com.intellij.diff.requests.SimpleDiffRequest
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.model.OverleafSyncConflict
import java.awt.BorderLayout
import java.awt.Dimension
import javax.swing.JComponent
import javax.swing.JPanel

/** One dialog per conflicting file: OK keeps the Overleaf version, Cancel keeps the local one. */
class OverleafConflictDialog(
    private val project: Project,
    private val conflict: OverleafSyncConflict
) : DialogWrapper(project, true) {

    init {
        title = "Overleaf sync conflict: ${conflict.path}"
        setOKButtonText(AcadusBundle.message("overleaf.conflict.keepRemote"))
        setCancelButtonText(AcadusBundle.message("overleaf.conflict.keepLocal"))
        init()
    }

    override fun createCenterPanel(): JComponent {
        val panel = JPanel(BorderLayout())
        panel.preferredSize = Dimension(700, 400)

        val contentFactory = DiffContentFactory.getInstance()
        val localContent = contentFactory.create(conflict.localContent ?: "")
        val remoteContent = contentFactory.create(conflict.remoteContent ?: "")

        val request = SimpleDiffRequest(
            "Overleaf sync conflict: ${conflict.path}",
            localContent,
            remoteContent,
            "Local (IDE)",
            "Overleaf"
        )

        val diffPanel = DiffManager.getInstance().createRequestPanel(project, disposable, null)
        diffPanel.setRequest(request)

        panel.add(diffPanel.component, BorderLayout.CENTER)
        return panel
    }
}
