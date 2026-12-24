package io.acadus.ui.comments

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.ProgressManager
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import io.acadus.AcadusBundle

/** Comment reads and writes run off the UI thread: they read files and ask Git for the author. */
internal fun <T> commentTask(project: Project, work: () -> T, done: (T) -> Unit) {
    ProgressManager.getInstance().run(object : Task.Backgroundable(project, AcadusBundle.message("comments.title"), false) {
        override fun run(indicator: ProgressIndicator) {
            val result = runCatching(work)
            ApplicationManager.getApplication().invokeLater({
                result.fold(done) {
                    Messages.showErrorDialog(project, it.message.orEmpty(), AcadusBundle.message("comments.title"))
                }
            }, project.disposed)
        }
    })
}
