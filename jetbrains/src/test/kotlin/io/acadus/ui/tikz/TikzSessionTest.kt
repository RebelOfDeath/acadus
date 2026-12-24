package io.acadus.ui.tikz

import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.command.undo.DocumentReference
import com.intellij.openapi.command.undo.DocumentReferenceManager
import com.intellij.openapi.command.undo.DocumentReferenceProvider
import com.intellij.openapi.command.undo.UndoManager
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.fileEditor.FileEditorState
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.util.UserDataHolderBase
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.engine.tikz.TestTikzWorkspace
import io.acadus.engine.tikz.TikzIconService
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.beans.PropertyChangeListener
import java.nio.file.Path
import java.util.concurrent.Executor
import javax.swing.JComponent
import javax.swing.JPanel

class TikzSessionTest : BasePlatformTestCase() {

    private val source = "Text.\n\\begin{tikzpicture}\n  \\node (a) at (0,0) {A};\n\\end{tikzpicture}\n"

    private lateinit var workspace: TestTikzWorkspace
    private lateinit var services: TikzServices
    private lateinit var session: TikzSession
    private val sent = mutableListOf<JsonObject>()
    private val opened = mutableListOf<Pair<Int?, Int?>>()
    private var userEditing = false

    private val ui = object : TikzHostUi {
        override fun confirm(title: String, message: String, confirmLabel: String) = true
        override fun pickImages(folder: Path) = emptyList<Path>()
        override fun chooseExportTarget(folder: Path, name: String, extension: String): Path? = null
        override fun error(message: String) = fail(message)
        override fun openSource(file: VirtualFile, from: Int?, to: Int?) {
            opened.add(from to to)
        }
        override fun history(redo: Boolean) {
            val undo = UndoManager.getInstance(project)
            val tab = UndoTarget()
            if (redo) undo.redo(tab) else undo.undo(tab)
        }
        override fun close() {}
        override fun isUserEditor(editor: Editor) = userEditing
    }

    /** What the diagram tab is to the IDE's undo: a file editor that names the document. */
    private inner class UndoTarget : UserDataHolderBase(), FileEditor, DocumentReferenceProvider {
        override fun getDocumentReferences(): Collection<DocumentReference> =
            listOf(DocumentReferenceManager.getInstance().create(myFixture.editor.document))
        override fun getComponent(): JComponent = JPanel()
        override fun getPreferredFocusedComponent(): JComponent? = null
        override fun getName() = "test"
        override fun setState(state: FileEditorState) {}
        override fun isModified() = false
        override fun isValid() = true
        override fun addPropertyChangeListener(listener: PropertyChangeListener) {}
        override fun removePropertyChangeListener(listener: PropertyChangeListener) {}
        override fun dispose() {}
        override fun getFile(): VirtualFile = myFixture.file.virtualFile
    }

    override fun setUp() {
        super.setUp()
        workspace = TestTikzWorkspace()
        val icons = TikzIconService(workspace.root.resolve("icons")) { url, _ ->
            if ("/search?" in url) """{"icons":["lucide:mail"]}"""
            else """{"icons":{"mail":{"body":"<path d='M0 0h1'/>"}},"width":24,"height":24}"""
        }
        services = TikzServices(workspace, icons)
        myFixture.configureByText("figure.tex", source)
        session = TikzSession(
            project, myFixture.file.virtualFile, myFixture.editor.document, 0, services, ui,
            send = { sent.add(it) }, background = Executor { it.run() }, onEdt = { it.run() },
        )
        Disposer.register(testRootDisposable, session)
    }

    override fun tearDown() {
        try {
            workspace.delete()
        } finally {
            super.tearDown()
        }
    }

    private val text get() = myFixture.editor.document.text

    private fun notify(name: String, payload: String = "null") =
        session.receive("""{"type":"notify","name":"$name","payload":$payload}""")

    private fun last(event: String): JsonObject =
        sent.last { it["name"]?.jsonPrimitive?.content == event }["payload"]!!.jsonObject

    private fun apply(version: Int, from: Int, to: Int, replacement: String): JsonObject {
        session.receive(
            """{"type":"request","id":1,"method":"applyChange","params":{"baseVersion":$version,""" +
                """"range":{"from":$from,"to":$to},"text":"$replacement","label":"Move node"}}""",
        )
        return sent.last { it["type"]?.jsonPrimitive?.content == "response" }["result"]!!.jsonObject
    }

    fun testOpenSendsTheDocument() {
        notify("ready")
        val open = last("open")
        assertEquals(source, open["source"]!!.jsonPrimitive.content)
        assertEquals(1, open["version"]!!.jsonPrimitive.int)
        assertEquals("figure.tex", open["title"]!!.jsonPrimitive.content)
        assertEquals("", open["context"]!!.jsonPrimitive.content)
        assertTrue(open["editable"]!!.jsonPrimitive.boolean)
        assertTrue(open["paperWidths"]!!.jsonArray.isEmpty())
    }

    fun testIconsAreSearchedOnlineOnlyOnceThatIsOn() {
        fun ask(method: String, params: String): JsonObject {
            session.receive("""{"type":"request","id":7,"method":"$method","params":$params}""")
            return sent.last { it["type"]?.jsonPrimitive?.content == "response" }["result"]!!.jsonObject
        }
        notify("ready")
        assertTrue(last("open")["icons"]!!.jsonPrimitive.boolean)
        assertFalse(ask("iconStatus", "{}")["online"]!!.jsonPrimitive.boolean)
        assertTrue(ask("searchIcons", """{"query":"mail"}""")["icons"]!!.jsonArray.isEmpty())
        assertTrue(ask("setOnlineIcons", """{"online":true}""")["online"]!!.jsonPrimitive.boolean)
        val icon = ask("searchIcons", """{"query":"mail"}""")["icons"]!!.jsonArray.single().jsonObject
        assertEquals("lucide:mail", icon["id"]!!.jsonPrimitive.content)
        assertEquals("ISC", icon["license"]!!.jsonPrimitive.content)
        assertEquals(24, icon["shape"]!!.jsonObject["width"]!!.jsonPrimitive.content.toDouble().toInt())
    }

    fun testApplyChangeIsOneUndoStep() {
        notify("ready")
        val at = source.indexOf("0,0")
        val result = apply(1, at, at + 3, "2,1")
        assertTrue(result["ok"]!!.jsonPrimitive.boolean)
        assertEquals(2, result["version"]!!.jsonPrimitive.int)
        assertEquals(source.replace("0,0", "2,1"), text)
        assertEquals(text, last("document")["source"]!!.jsonPrimitive.content)
        assertTrue(UndoManager.getInstance(project).getUndoActionNameAndDescription(UndoTarget()).first.contains("Move node"))
        notify("undo")
        assertEquals(source, text)
        assertEquals(source, last("document")["source"]!!.jsonPrimitive.content)
        notify("redo")
        assertEquals(source.replace("0,0", "2,1"), text)
    }

    fun testStaleChangeIsRefusedAndAnsweredWithTheDocument() {
        notify("ready")
        WriteCommandAction.runWriteCommandAction(project) { myFixture.editor.document.insertString(0, "% typed\n") }
        assertEquals("% typed\n$source", last("document")["source"]!!.jsonPrimitive.content)
        val result = apply(1, 0, 0, "x")
        assertFalse(result["ok"]!!.jsonPrimitive.boolean)
        assertTrue(result["stale"]!!.jsonPrimitive.boolean)
        assertEquals("% typed\n$source", text)
        assertTrue(apply(2, 0, 0, "x")["ok"]!!.jsonPrimitive.boolean)
    }

    fun testChangeOutsideTheDocumentIsRefused() {
        notify("ready")
        assertFalse(apply(1, 0, source.length + 1, "x")["ok"]!!.jsonPrimitive.boolean)
        assertEquals(source, text)
    }

    fun testReadOnlyDocumentIsNotChanged() {
        notify("ready")
        myFixture.editor.document.setReadOnly(true)
        try {
            val result = apply(1, 0, 0, "x")
            assertFalse(result["ok"]!!.jsonPrimitive.boolean)
            assertFalse(result["stale"]!!.jsonPrimitive.boolean)
            assertEquals(source, text)
        } finally {
            myFixture.editor.document.setReadOnly(false)
        }
    }

    fun testPictureIsFollowedWhenAnotherAppearsAboveIt() {
        notify("ready")
        val opens = sent.count { it["name"]?.jsonPrimitive?.content == "open" }
        WriteCommandAction.runWriteCommandAction(project) {
            myFixture.editor.document.insertString(0, "\\begin{tikzpicture}\n\\end{tikzpicture}\n")
        }
        assertEquals(1, session.figureIndex)
        assertEquals(opens + 1, sent.count { it["name"]?.jsonPrimitive?.content == "open" })
        assertEquals(1, last("open")["figureIndex"]!!.jsonPrimitive.int)
    }

    fun testSelectionGoesBothWaysWithoutEcho() {
        notify("ready")
        userEditing = true
        val from = source.indexOf("\\node")
        val to = source.indexOf("{A};") + 4
        notify("selection", """{"ranges":[{"from":$from,"to":$to}]}""")
        assertEquals(source.substring(from, to), myFixture.editor.selectionModel.selectedText)
        assertTrue("the selection set from the diagram is not sent back", sent.none { it["name"]?.jsonPrimitive?.content == "sourceSelection" })
        myFixture.editor.selectionModel.removeSelection()
        myFixture.editor.caretModel.moveToOffset(from + 2)
        assertEquals(from + 2, last("sourceSelection")["range"]!!.jsonObject["from"]!!.jsonPrimitive.int)
        val count = sent.size
        myFixture.editor.caretModel.moveToOffset(0)
        assertEquals("outside the picture", count, sent.size)
        userEditing = false
        myFixture.editor.caretModel.moveToOffset(from)
        assertEquals("not the person's caret", count, sent.size)
    }

    fun testOpenSourceWithoutARangeGoesToThePicture() {
        notify("openSource", "{}")
        val start = source.indexOf("\\begin")
        assertEquals(start to start, opened.single())
    }

    fun testLibraryLineIsAddedWhereThePreambleIs() {
        notify("ready")
        session.receive("""{"type":"request","id":2,"method":"addLibraries","params":{"libraries":["fit"]}}""")
        assertEquals("Text.\n\\usetikzlibrary{fit}\n\\begin{tikzpicture}", text.substringBefore("\n  \\node"))
    }

    fun testVersionsOnlyRise() {
        val versions = TikzDocumentVersions()
        assertEquals(1, versions.of("a", "x"))
        assertEquals(1, versions.of("a", "x"))
        assertEquals(2, versions.of("a", "y"))
        assertEquals(3, versions.of("a", "x"))
    }

    fun testNewDiagram() {
        workspace.write("main.tex", "\\documentclass{article}\n\\begin{document}\n\\end{document}\n")
        val plan = TikzNewDiagram.plan(services, workspace.root.resolve("main.tex"), null)
        assertEquals(workspace.root.resolve("figures"), plan.folder)
        assertTrue(TikzNewDiagram.needsTikz(plan))
        assertNull(TikzNewDiagram.stem("../x"))
        assertEquals("model", TikzNewDiagram.stem(" model.tikz "))
        val created = TikzNewDiagram.create(services, plan, "model")!!
        assertNull("never overwritten", TikzNewDiagram.create(services, plan, "model"))
        TikzNewDiagram.insertInput(project, myFixture.editor, plan, created)
        assertTrue(text.contains("\\input{figures/model.tikz}"))
    }
}
