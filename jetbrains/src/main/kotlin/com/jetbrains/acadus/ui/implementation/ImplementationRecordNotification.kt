package com.jetbrains.acadus.ui.implementation

import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.ui.EditorNotificationPanel
import com.intellij.ui.EditorNotificationProvider
import com.jetbrains.acadus.implementation.ImplementationRecord
import com.jetbrains.acadus.ui.TrajectoryTab
import java.util.function.Function
import javax.swing.JComponent

/** A banner on `.acadus/implementations/<id>.json`: the idea version it was built for, and its trajectory. */
class ImplementationRecordNotification : EditorNotificationProvider, DumbAware {
    override fun collectNotificationData(project: Project, file: VirtualFile): Function<in FileEditor, out JComponent?>? {
        if (file.extension != "json" || file.parent?.path?.endsWith(".acadus/implementations") != true) return null
        val record = runCatching { ImplementationRecord.read(java.io.File(file.path)) }.getOrNull() ?: return null
        return Function { _ ->
            EditorNotificationPanel(EditorNotificationPanel.Status.Info).apply {
                text = "Implementation of plan ${record.plan} for ${record.idea.idea}@${record.idea.version} (${record.state})."
                createActionLabel("Idea trajectory") { TrajectoryTab.open(project, record.idea.idea) }
            }
        }
    }
}
