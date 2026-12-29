package io.acadus.ui.slides

import com.intellij.ide.BrowserUtil
import com.intellij.ide.FileIconProvider
import com.intellij.openapi.fileChooser.FileChooser
import com.intellij.openapi.fileChooser.FileChooserDescriptor
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.fileEditor.FileEditorPolicy
import com.intellij.openapi.fileEditor.FileEditorProvider
import com.intellij.openapi.fileEditor.ex.FileEditorManagerEx
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.vfs.VirtualFile
import io.acadus.AcadusBundle
import io.acadus.AcadusIcons
import io.acadus.engine.slides.SlideTex
import io.acadus.ui.AcadusNotifications
import io.acadus.ui.page.IdePageUi
import io.acadus.ui.page.PageFileEditor
import io.acadus.ui.page.PageTabs
import io.acadus.ui.page.PageVirtualFile
import io.acadus.ui.tikz.TikzOpener
import java.awt.event.KeyEvent
import java.nio.file.Path
import javax.swing.Icon

/** The editor-tab "file" of the slides of one source file. */
class SlidesVirtualFile(source: VirtualFile, val slide: Int) : PageVirtualFile(source, "slides")

class SlideEditorProvider : FileEditorProvider, DumbAware {
    override fun accept(project: Project, file: VirtualFile): Boolean = file is SlidesVirtualFile
    override fun createEditor(project: Project, file: VirtualFile): FileEditor = SlideEditor(project, file as SlidesVirtualFile)
    override fun getEditorTypeId(): String = "acadus-slides"
    override fun getPolicy(): FileEditorPolicy = FileEditorPolicy.HIDE_DEFAULT_EDITOR
}

/** The icon of the editor's tab. */
class SlidesIconProvider : FileIconProvider, DumbAware {
    override fun getIcon(file: VirtualFile, flags: Int, project: Project?): Icon? = AcadusIcons.Slides.takeIf { file is SlidesVirtualFile }
}

/** The slide editor in an editor tab: the page in JCEF, and [SlideSession] as its host. */
class SlideEditor(project: Project, tab: SlidesVirtualFile) : PageFileEditor(tab, SlidesPage, CANVAS_KEYS, richText = true) {

    val session = SlideSession(
        project, tab.source, document, tab.slide, SlideProjectService.getInstance(project).services, IdeUi(project), view::send,
    )

    init {
        Disposer.register(this, session)
        view.start(session::receive)
    }

    override fun getName(): String = "Slides"

    private inner class IdeUi(project: Project) : IdePageUi(project, this@SlideEditor, view), SlideHostUi {
        override val pickTitle = AcadusBundle.message("slides.pickImages")

        override fun chooseExportTarget(folder: Path, name: String, extension: String): Path? =
            chooseTarget(AcadusBundle.message("slides.export"), folder, name, extension)

        override fun askTemplate(suggested: String): SlideHostUi.TemplateName? = onEdt {
            val dialog = SaveTemplateDialog(project, suggested)
            if (dialog.showAndGet()) SlideHostUi.TemplateName(dialog.name, dialog.inProject) else null
        }

        override fun chooseTemplateSource(): Path? = onEdt {
            val descriptor = FileChooserDescriptor(true, true, false, false, false, false)
                .withTitle(AcadusBundle.message("slides.template.add"))
                .withDescription(AcadusBundle.message("slides.template.add.description"))
                .withFileFilter { it.extension?.lowercase() == "tex" }
            FileChooser.chooseFile(descriptor, project, null)?.let { it.fileSystem.getNioPath(it) }
        }

        override fun browse(file: Path): Boolean {
            BrowserUtil.browse(file)
            return true
        }

        override fun editDiagram(file: VirtualFile, figureIndex: Int) = TikzOpener.open(project, file, figureIndex)

        override fun error(message: String) = AcadusNotifications.slidesError(project, message)
    }

    private companion object {
        /** `key` of the page's handler, and the key codes that type it. */
        val CANVAS_KEYS = listOf(
            "a" to listOf(KeyEvent.VK_A),
            "d" to listOf(KeyEvent.VK_D),
            "m" to listOf(KeyEvent.VK_M),
            "0" to listOf(KeyEvent.VK_0, KeyEvent.VK_NUMPAD0),
            "=" to listOf(KeyEvent.VK_EQUALS, KeyEvent.VK_PLUS, KeyEvent.VK_ADD),
            "-" to listOf(KeyEvent.VK_MINUS, KeyEvent.VK_SUBTRACT),
            "]" to listOf(KeyEvent.VK_CLOSE_BRACKET),
            "[" to listOf(KeyEvent.VK_OPEN_BRACKET),
        )
    }
}

/** Opens the slide editor beside the source, or says why it cannot. */
object SlidesOpener {

    /** Why the editor cannot be shown here, or null when it can. */
    fun unavailable(): String? =
        if (!SlidesPage.isBundled) AcadusBundle.message("slides.notBundled") else PageTabs.noBrowser("the slide editor", "the slides")

    /** Shows the slide of [source] at [offset], or the slide shown last when there is none. EDT. */
    fun open(project: Project, source: VirtualFile, offset: Int?) {
        unavailable()?.let {
            AcadusNotifications.slidesError(project, it)
            return
        }
        val manager = FileEditorManagerEx.getInstanceEx(project)
        val existing = manager.openFiles.filterIsInstance<SlidesVirtualFile>().firstOrNull { it.source == source }
        if (existing != null) {
            manager.openFile(existing, true)
            if (offset != null) manager.getEditors(existing).filterIsInstance<SlideEditor>().forEach { it.session.show(offset) }
            return
        }
        PageTabs.openBeside(project, source, SlidesVirtualFile(source, slideOf(project, source, offset)))
    }

    private fun slideOf(project: Project, source: VirtualFile, offset: Int?): Int {
        val document = FileDocumentManager.getInstance().getDocument(source)
        if (offset != null && document != null) return SlideTex.slideAt(document.text, offset)
        return SlideProjectService.getInstance(project).services.shown[source.url] ?: 0
    }
}
