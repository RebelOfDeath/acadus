package io.acadus.engine.slides

import io.acadus.engine.tikz.TestTikzWorkspace
import io.acadus.engine.tikz.TikzIo
import io.acadus.engine.tikz.TikzProcessResult
import junit.framework.TestCase
import java.nio.file.Files
import java.nio.file.Path
import kotlin.io.path.name

/** The cases of `core/test/slides/templates.test.ts`. */
class SlideTemplateServiceTest : TestCase() {

    private val mine = """\documentclass{beamer}
\usetheme{house}
\usepackage{helper}
\usepackage{booktabs}
\graphicspath{{img/}}
\logo{\includegraphics{logo}}
\begin{document}
\begin{frame}x\end{frame}
\end{document}
"""

    private lateinit var workspace: TestTikzWorkspace
    private lateinit var home: Path
    private lateinit var templates: SlideTemplateService

    /** What `kpsewhich` does not know. */
    private var lacking = Regex("^$")

    override fun setUp() {
        workspace = TestTikzWorkspace()
        home = Files.createTempDirectory("home-").toRealPath()
        workspace.program = { argv, _, _ ->
            if (argv.first() == "kpsewhich") TikzProcessResult(1, argv.drop(1).filter { !lacking.containsMatchIn(it) }.joinToString("") { "/tex/$it\n" })
            else TikzProcessResult(-1, startError = true)
        }
        templates = SlideTemplateService(workspace, home)
    }

    override fun tearDown() {
        workspace.delete()
        TikzIo.deleteRecursively(home)
    }

    private fun writeDeck() {
        workspace.write("talks/me.tex", mine)
        workspace.write("talks/beamerthemehouse.sty", "\\RequirePackage{deeper}\n\\setbeamertemplate{logo}{}\n")
        workspace.write("talks/helper.sty", "\\includegraphics{../secret.png}")
        workspace.write("talks/deeper.sty", "% deeper")
        workspace.write("talks/unrelated.sty", "x")
        workspace.write("talks/img/logo.png", "PNG")
        workspace.write("talks/fonts/a.ttf", "font")
        workspace.write("secret.png", "secret")
    }

    private fun names(folder: Path): List<String> = Files.list(folder).use { files -> files.map { it.name }.sorted().toList() }

    private fun refused(expected: String, work: () -> Unit) {
        val message = try {
            work()
            null
        } catch (e: SlideTemplateRefused) {
            e.message
        }
        assertTrue("$message", message != null && expected in message)
    }

    fun testListsTheBuiltInOnesWithWhatIsMissing() {
        lacking = Regex("focus")
        val all = templates.list()
        assertTrue(all.size >= 10)
        for (template in all) {
            assertEquals(SlideTemplate.Origin.BUILT_IN, template.origin)
            assertFalse(template.name == template.id)
            assertTrue(template.id, template.description.length > 20)
            assertTrue(template.id, template.preview!!.startsWith("data:image/png;base64,"))
            assertEquals(template.id, if (template.id == "focus") listOf("beamerthemefocus.sty") else emptyList<String>(), template.missing)
        }
        assertEquals("one question for all", 1, workspace.commands.size)
    }

    fun testWithoutKpsewhichNothingIsCalledMissing() {
        workspace.program = { _, _, _ -> TikzProcessResult(-1, startError = true) }
        assertTrue(templates.list().all { it.missing.isEmpty() })
    }

    fun testWritesADeckWithItsTitleAndOverwritesNothing() {
        val file = workspace.root.resolve("slides/talk.tex")
        val made = templates.create("page", file, "On \$x\$")
        assertEquals(emptyList<String>(), made.warnings)
        val text = Files.readString(file)
        assertTrue(text, "\\title{On \$x\$}" in text)
        assertFalse("InputIfFileExists{" in text)
        assertEquals(listOf("acadus.sty", "talk.tex"), names(file.parent))
        refused("exists already") { templates.create("page", file) }
        refused("unbalanced") { templates.create("page", workspace.root.resolve("b.tex"), "a}b") }
        refused("There is no template") { templates.create("../page", workspace.root.resolve("b.tex")) }
        refused("outside the project") { templates.create("page", home.resolve("b.tex")) }
        assertFalse(Files.exists(workspace.root.resolve("b.tex")))
    }

    fun testSavesADeckWithTheFilesItNeedsAndMakesDecksFromIt() {
        writeDeck()
        val added = templates.add(workspace.root.resolve("talks/me.tex"), inProject = false, "Häuser & Co", mine.replace("{frame}x", "{frame}unsaved"))
        assertEquals("hauser-co", added.template.id)
        assertEquals("Häuser & Co", added.template.name)
        assertEquals(SlideTemplate.Origin.PERSONAL, added.template.origin)
        assertEquals(emptyList<String>(), added.template.missing)
        assertEquals(listOf("../secret.png is outside the folder of the deck or a link, so it was not copied."), added.notes)
        val folder = home.resolve(".acadus/slide-templates/hauser-co")
        val files = listOf("beamerthemehouse.sty", "deeper.sty", "fonts", "helper.sty", "img")
        assertEquals((files + listOf("main.tex", "template.json")).sorted(), names(folder))
        assertTrue("unsaved" in Files.readString(folder.resolve("main.tex")))

        // A file in the way stops everything.
        workspace.write("new/helper.sty", "different")
        refused("helper.sty") { templates.create("hauser-co", workspace.root.resolve("new/a.tex")) }
        assertEquals(listOf("helper.sty"), names(workspace.root.resolve("new")))
        templates.create("hauser-co", workspace.root.resolve("other/a.tex"))
        assertEquals((files + "a.tex").sorted(), names(workspace.root.resolve("other")))
        // Again with the same name: a new folder.
        val again = templates.add(workspace.root.resolve("talks/me.tex"), inProject = true, "Häuser & Co")
        assertEquals("hauser-co-2", again.template.id)
        assertEquals(SlideTemplate.Origin.PROJECT, again.template.origin)
    }

    fun testAddsAFolderWithoutFollowingLinks() {
        workspace.write("in/deck.tex", mine)
        workspace.write("in/part.tex", "just text")
        workspace.write("in/run.sh", "rm")
        workspace.write("in/template.json", """{"name": "From \n folder", "packages": ["../evil", "house", 3]}""")
        val secret = workspace.write("secret.txt", "secret")
        workspace.write("two/a.tex", mine)
        workspace.write("two/b.tex", mine)
        workspace.write("none/a.sty", "")
        Files.createSymbolicLink(workspace.root.resolve("in/notes.txt"), secret)
        val added = templates.add(workspace.root.resolve("in"), inProject = true)
        assertEquals("from-folder", added.template.id)
        assertEquals("From folder", added.template.name)
        assertEquals(listOf("notes.txt is a link and was left out."), added.notes)
        val folder = workspace.root.resolve(".acadus/slide-templates/from-folder")
        assertEquals(listOf("main.tex", "part.tex", "template.json"), names(folder))
        val described = Files.readString(folder.resolve("template.json"))
        assertTrue(described, "house.sty" in described && "evil" !in described)
        refused("several documents") { templates.add(workspace.root.resolve("two"), inProject = true) }
        refused("no .tex file") { templates.add(workspace.root.resolve("none"), inProject = true) }
        // A template folder whose document is a link does not count.
        val bad = Files.createDirectories(workspace.root.resolve(".acadus/slide-templates/bad"))
        Files.createSymbolicLink(bad.resolve("main.tex"), workspace.root.resolve("in/deck.tex"))
        assertFalse(templates.list().any { it.id == "bad" })
    }

    fun testATemplateOfTheProjectHidesABuiltInOne() {
        workspace.write(".acadus/slide-templates/madrid/main.tex", mine)
        val madrid = templates.list().single { it.id == "madrid" }
        assertEquals(SlideTemplate.Origin.PROJECT, madrid.origin)
        assertEquals("madrid", madrid.name)
    }

    fun testChangesTheThemeOfADeckAndCopiesWhatTheThemeNeeds() {
        writeDeck()
        templates.add(workspace.root.resolve("talks/me.tex"), inProject = true, "House")
        val source = "\\documentclass{beamer}\n\\usetheme{Madrid}\n\\begin{document}\n\\end{document}\n"
        val file = workspace.root.resolve("d/deck.tex")
        val done = templates.apply("house", file, source)
        assertTrue("\\usetheme{house}" in done.source)
        assertFalse("Madrid" in done.source)
        assertEquals(5, done.copied.size)
        assertTrue("beamerthemehouse.sty" in names(file.parent))
        refused("preamble") { templates.apply("house", file, "part") }

        lacking = Regex("metropolis")
        val metropolis = SlideTemplateService(workspace, home).apply("metropolis", file, source)
        assertEquals(
            listOf(
                "The template needs beamerthememetropolis.sty, which this TeX installation does not have. " +
                    "It is in the package beamertheme-metropolis.",
            ),
            metropolis.warnings,
        )
    }

    fun testTheCopyOfTheTemplatesIsCurrent() {
        val source = Path.of("../vscode/packages/core/resources/slide-templates")
        if (!Files.isDirectory(source)) return
        Files.walk(source).use { files ->
            files.filter { Files.isRegularFile(it) && !it.name.startsWith(".") }.forEach { file ->
                val name = source.relativize(file).toString()
                val copy = javaClass.getResourceAsStream("/slide-templates/$name")?.use { it.readBytes() }
                assertTrue("$name: run python3 scripts/sync-slide-templates.py", copy != null && copy.contentEquals(Files.readAllBytes(file)))
            }
        }
    }
}
