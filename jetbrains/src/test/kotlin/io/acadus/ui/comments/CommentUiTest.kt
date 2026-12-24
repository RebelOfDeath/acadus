package io.acadus.ui.comments

import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.impl.DocumentMarkupModel
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.testFramework.PlatformTestUtil
import io.acadus.actions.CommentOnSelectionAction
import io.acadus.engine.comments.CommentList
import io.acadus.engine.comments.CommentProblem
import io.acadus.engine.comments.CommentTestCase
import io.acadus.mcp.CommentOps
import java.io.File

class CommentUiTest : CommentTestCase() {

    /**
     * The light project is shared between tests, so a document of this path can still be in memory, with the
     * text of an earlier test.
     */
    private fun forgetDocument() {
        val file = LocalFileSystem.getInstance().refreshAndFindFileByIoFile(tex) ?: return
        FileEditorManager.getInstance(project).closeFile(file)
        file.refresh(false, false)
        val documents = FileDocumentManager.getInstance()
        documents.getCachedDocument(file)?.let { WriteCommandAction.runWriteCommandAction(project) { documents.reloadFromDisk(it) } }
    }

    override fun tearDown() {
        try {
            if (tex.exists()) forgetDocument()
        } finally {
            super.tearDown()
        }
    }

    private fun openManuscript() = run {
        forgetDocument()
        val file = LocalFileSystem.getInstance().refreshAndFindFileByIoFile(tex)!!
        myFixture.openFileInEditor(file)
        myFixture.editor
    }

    private fun marks() = DocumentMarkupModel.forDocument(myFixture.editor.document, project, true)
        .allHighlighters.filter { it.gutterIconRenderer is CommentGutterIcon }

    fun testTheTextOfAThreadIsMarkedAndAThreadWithoutItsTextIsNot() {
        val editor = openManuscript()
        val started = start()
        val markers = project.service<CommentMarkers>()

        markers.draw(comments.list().threads)
        val mark = marks().single()
        assertEquals("beats", editor.document.charsSequence.substring(mark.startOffset, mark.endOffset))

        val gone = comments.list().threads.map { it.copy(place = null, lost = "gone") }
        markers.draw(gone)
        assertTrue(marks().isEmpty())
        assertEquals(
            "By how much?" to "Ada Lovelace, paper/main.tex, text removed",
            CommentsPanel.describe(gone.single { it.thread.id == started.thread.id })
        )
    }

    fun testTheWindowEscapesTheTextAndLinksOnlyWhatIsAReference() {
        val started = start("<a href='delete:0'>x</a> see @run:r1 and https://example.org/a")
        comments.reply(started.thread.id, "Done.", agent = true)
        val thread = comments.thread(started.thread.id)

        val html = CommentHtml.thread(thread, "Ada Lovelace")

        assertFalse(html.contains("<a href='delete:0'>x</a>"))
        assertTrue(html.contains("&lt;a href="))
        assertTrue(html.contains("<a href='link:0:0'>@run:r1</a>"))
        assertEquals("r1", CommentHtml.link(thread, "link:0:0")?.target)
        assertEquals("web", CommentHtml.link(thread, "link:0:1")?.kind)
        assertNull(CommentHtml.link(thread, "link:9:0"))
        // Only the person's own message can be changed; the agent's cannot.
        assertEquals(1, Regex("href='edit:").findAll(html).count())
        assertFalse(CommentHtml.thread(thread, "Grace Hopper").contains("href='edit:"))
    }

    fun testTheMarkMovesWithTypingAndAnEditedTextSaysSo() {
        val editor = openManuscript()
        val started = start()
        val markers = project.service<CommentMarkers>()
        markers.draw(comments.list().threads)
        fun marked() = marks().single().let { editor.document.charsSequence.substring(it.startOffset, it.endOffset) }

        WriteCommandAction.runWriteCommandAction(project) { editor.document.insertString(0, "New. ") }
        assertEquals("beats", marked())

        WriteCommandAction.runWriteCommandAction(project) {
            val at = editor.document.text.indexOf("beats")
            editor.document.replaceString(at, at + "beats".length, "matches")
        }
        val thread = comments.thread(started.thread.id)
        assertEquals("matches", thread.place?.current)
        markers.draw(listOf(thread))
        assertEquals("matches", marked())
        val html = CommentHtml.thread(thread, "Ada Lovelace")
        assertTrue(html.contains("text changed") && html.contains("beats") && html.contains("matches"))
        assertTrue(CommentsPanel.describe(thread).second.endsWith("line 2, text changed"))
        val info = CommentOps(project).list("", started.thread.id, false).threads.single()
        assertEquals(listOf(true, "beats", "matches"), listOf(info.textChanged, info.quote, info.currentText))
    }

    fun testCommentOnSelectionStartsAThreadOnTheSelectedText() {
        val editor = openManuscript()
        val at = editor.document.text.indexOf("It is fast")
        editor.selectionModel.setSelection(at, at + "It is fast".length)

        CommentOnSelectionAction().comment(project, editor, "paper/main.tex") { "  How fast?  " }
        PlatformTestUtil.dispatchAllInvocationEventsInIdeEventQueue()

        val thread = comments.list().threads.single().thread
        assertEquals("It is fast", thread.anchor.quote)
        assertEquals("How fast?", thread.messages.single().text)

        CommentOnSelectionAction().comment(project, editor, "paper/main.tex") { null }
        assertEquals(1, comments.list().threads.size)
    }

    fun testTheThreadWindowAndTheTabCanBeBuilt() {
        val started = start()
        val dialog = CommentThreadDialog(project, started.thread.id)
        PlatformTestUtil.dispatchAllInvocationEventsInIdeEventQueue()
        dialog.close(0)

        val parent = Disposer.newDisposable()
        try {
            CommentsPanel(project, parent).show(CommentList(comments.list().threads, listOf(CommentProblem("a.json", "is <broken>"))))
        } finally {
            Disposer.dispose(parent)
        }
    }

    fun testALinkCannotLeaveTheProject() {
        assertNotNull(CommentLinkOpener.projectFile(project, "paper/main.tex"))
        assertNull(CommentLinkOpener.projectFile(project, "../outside.txt"))
        assertNull(CommentLinkOpener.projectFile(project, "paper/none.tex"))
        val outside = File.createTempFile("outside", ".txt")
        try {
            java.nio.file.Files.createSymbolicLink(File(baseDir, "paper/way-out.txt").toPath(), outside.toPath())
            assertNull(CommentLinkOpener.projectFile(project, "paper/way-out.txt"))
        } finally {
            outside.delete()
        }
    }

}
