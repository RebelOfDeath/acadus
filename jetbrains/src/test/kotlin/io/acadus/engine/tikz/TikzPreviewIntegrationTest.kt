package io.acadus.engine.tikz

import junit.framework.TestCase
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.TimeUnit

/** Compiles with the machine's TeX, and passes where there is none. */
class TikzPreviewIntegrationTest : TestCase() {

    private fun installed(program: String) = System.getenv("PATH").orEmpty().split(':').any { Files.isExecutable(Path.of(it, program)) }

    fun testAPictureOfAnIcmlPaperCompiles() {
        if (!installed("latex") || !installed("dvisvgm")) return
        val workspace = TestTikzWorkspace()
        workspace.program = { argv, cwd, _ ->
            val log = Files.createTempFile("tikz-run-", ".log")
            val process = ProcessBuilder(argv).directory(cwd.toFile()).redirectErrorStream(true).redirectOutput(log.toFile()).start()
            if (!process.waitFor(90, TimeUnit.SECONDS)) process.destroyForcibly()
            TikzProcessResult(process.waitFor(), Files.readString(log, Charsets.ISO_8859_1)).also { Files.delete(log) }
        }
        try {
            val style = Path.of("src/main/resources/templates/icml/icml2026.sty")
            Files.list(style.parent).use { files ->
                files.filter(Files::isRegularFile).forEach { workspace.write(it.fileName.toString(), Files.readAllBytes(it)) }
            }
            val name = style.fileName.toString().removeSuffix(".sty")
            val file = workspace.write(
                "paper.tex",
                "\\documentclass{article}\n\\usepackage{tikz}\n\\usepackage{$name}\n\\begin{document}\n" +
                    "\\begin{tikzpicture}\\node[draw] {ICML};\\end{tikzpicture}\n\\end{document}\n",
            )
            val contexts = TikzContextService(workspace)
            val preview = TikzPreviewService(workspace, contexts, TikzGraphicsService(workspace, contexts))
            val result = preview.preview(file, workspace.readText(file)!!, 0)
            assertTrue(result.toString(), result is TikzCompile.Done)
        } finally {
            workspace.delete()
        }
    }
}
