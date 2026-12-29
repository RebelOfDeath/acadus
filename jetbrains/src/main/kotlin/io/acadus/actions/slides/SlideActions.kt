package io.acadus.actions.slides

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.diagnostic.logger
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.DumbAwareAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import io.acadus.AcadusBundle
import io.acadus.engine.slides.SlideTemplate
import io.acadus.engine.slides.SlideTemplateRefused
import io.acadus.engine.slides.SlideTex
import io.acadus.ui.AcadusNotifications
import io.acadus.ui.slides.NewPresentation
import io.acadus.ui.slides.NewPresentationDialog
import io.acadus.ui.slides.SlideProjectService
import io.acadus.ui.slides.SlidesOpener
import java.io.IOException
import java.nio.file.Path

private fun isTex(file: VirtualFile?): Boolean =
    file != null && !file.isDirectory && file.isInLocalFileSystem && file.extension?.lowercase() == "tex"

private fun textOf(file: VirtualFile): String? =
    ReadAction.compute<String?, RuntimeException> { if (file.isValid) FileDocumentManager.getInstance().getDocument(file)?.text else null }

/** `Edit Slides`: the slide at the caret of the Beamer file at hand. Shown on files that have slides. */
class EditSlidesAction : DumbAwareAction() {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val file = e.getData(CommonDataKeys.VIRTUAL_FILE)
        e.presentation.isEnabledAndVisible = e.project != null && isTex(file) && textOf(file!!)?.let(SlideTex::isDeck) == true
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val file = e.getData(CommonDataKeys.VIRTUAL_FILE)?.takeIf(::isTex) ?: return
        val document = FileDocumentManager.getInstance().getDocument(file) ?: return
        if (!SlideTex.isDeck(document.text)) {
            AcadusNotifications.slidesError(project, AcadusBundle.message("slides.noFrames", file.name))
            return
        }
        SlidesOpener.open(project, file, e.getData(CommonDataKeys.EDITOR)?.takeIf { it.document === document }?.caretModel?.offset)
    }
}

/** `New Presentation`: a deck from a template, in the folder at hand, opened in the slide editor. */
class NewPresentationAction : DumbAwareAction() {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project?.basePath != null
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val services = SlideProjectService.getInstance(project).services
        val root = services.tikz.workspace.root
        val chosen = e.getData(CommonDataKeys.VIRTUAL_FILE)?.takeIf { it.isInLocalFileSystem }?.let { if (it.isDirectory) it else it.parent }
        val folder = chosen?.let { Path.of(it.path) }?.takeIf { services.tikz.workspace.inProject(it) } ?: root
        object : Task.Backgroundable(project, AcadusBundle.message("slides.new.reading"), true) {
            private var templates = emptyList<SlideTemplate>()

            override fun run(indicator: ProgressIndicator) {
                templates = services.templates.list()
            }

            override fun onSuccess() = ask(project, folder, root, templates)
        }.queue()
    }

    private fun ask(project: Project, folder: Path, root: Path, templates: List<SlideTemplate>) {
        if (templates.isEmpty()) {
            AcadusNotifications.slidesError(project, AcadusBundle.message("slides.new.noTemplates"))
            return
        }
        val shown = root.toAbsolutePath().relativize(folder.toAbsolutePath()).toString()
        val dialog = NewPresentationDialog(project, templates, shown)
        if (!dialog.showAndGet()) return
        val stem = dialog.stem ?: return
        val template = dialog.template.id
        val title = dialog.heading
        object : Task.Backgroundable(project, AcadusBundle.message("slides.new.creating"), false) {
            override fun run(indicator: ProgressIndicator) = create(project, template, folder, stem, title)
        }.queue()
    }

    private fun create(project: Project, template: String, folder: Path, stem: String, title: String) {
        val written = try {
            NewPresentation.create(SlideProjectService.getInstance(project).services, template, folder, stem, title)
        } catch (e: SlideTemplateRefused) {
            AcadusNotifications.slidesError(project, e.message)
            return
        } catch (e: IOException) {
            logger<NewPresentationAction>().warn("A presentation could not be created", e)
            AcadusNotifications.slidesError(project, AcadusBundle.message("slides.new.failed", e.message ?: e.toString()))
            return
        }
        val file = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(written.file) ?: return
        if (written.warnings.isNotEmpty()) AcadusNotifications.slidesError(project, written.warnings.joinToString("\n"))
        ApplicationManager.getApplication().invokeLater({
            if (SlidesOpener.unavailable() == null) SlidesOpener.open(project, file, null)
            else FileEditorManager.getInstance(project).openFile(file, true)
        }, project.disposed)
    }
}
