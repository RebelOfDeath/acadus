package io.acadus.engine.slides

import io.acadus.engine.tikz.TestTikzWorkspace
import io.acadus.engine.tikz.TikzIo
import io.acadus.ui.slides.SlideServices
import io.acadus.ui.tikz.TikzServices
import junit.framework.TestCase
import java.io.ByteArrayInputStream
import java.nio.file.Files
import java.nio.file.Path
import java.util.Base64
import javax.imageio.ImageIO

/** Makes decks from the templates with the machine's TeX, and passes where there is none. */
class SlideTemplatesIntegrationTest : TestCase() {

    private val installed = SlideDecks.installed("pdflatex", "kpsewhich")
    private lateinit var workspace: TestTikzWorkspace
    private lateinit var home: Path
    private lateinit var services: SlideServices

    override fun setUp() {
        workspace = TestTikzWorkspace()
        SlideDecks.runPrograms(workspace)
        home = Files.createTempDirectory("home-").toRealPath()
        services = SlideServices(TikzServices(workspace), { emptyList() }, workspace.cacheDir, home)
    }

    override fun tearDown() {
        services.compile.dispose()
        workspace.delete()
        TikzIo.deleteRecursively(home)
    }

    fun testEveryBuiltInTemplateThatThisTexHasCompiles() {
        if (!installed) return
        for (template in services.templates.list()) {
            if (template.missing.isNotEmpty()) continue
            val file = services.templates.create(template.id, workspace.root.resolve("${template.id}/talk.tex"), "A title").file
            val source = Files.readString(file)
            val result = services.compile.compile(file, source, SlideTex.plain(source), SlideScope.DECK)
            assertTrue("${template.id}: ${(result as? SlideCompile.Failed)?.failure?.problems}", result is SlideCompile.Done)
        }
    }

    fun testATemplateOfAPersonGetsAPicture() {
        if (!installed) return
        val deck = workspace.write("a.tex", "\\documentclass{beamer}\\begin{document}\\begin{frame}Hi\\end{frame}\\end{document}")
        val url = services.templates.add(deck, inProject = false).template.preview!!
        val picture = ImageIO.read(ByteArrayInputStream(Base64.getDecoder().decode(url.substringAfter(','))))
        assertEquals(480, picture.width)
    }
}
