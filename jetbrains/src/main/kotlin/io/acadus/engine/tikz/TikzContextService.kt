package io.acadus.engine.tikz

import java.nio.file.Files
import java.nio.file.Path

/** A local file that a preamble reads. */
data class TikzPreambleFile(val file: Path, val content: String)

/** What TeX has read before a picture of one document. */
data class TikzContext(
    /**
     * Text for the diagram engine: the root document's preamble, with the definitions of the files it inputs and
     * of its local packages written out. Without the preamble when the document has its own. A document that
     * uses `\acadusvalue` gets its definition here, with the current values.
     */
    val context: String,
    /** The same written out preamble, also for a document with its own. */
    val inlined: String,
    /** The preamble TeX compiles with, up to `\begin{document}`. Empty when there is no document at all. */
    val preamble: String,
    /** The preamble is the document's own, so its line numbers are the document's. */
    val ownPreamble: Boolean,
    /** The file whose preamble this is. */
    val rootFile: Path?,
    /** The folder TeX runs in: relative names are read from here. */
    val rootDir: Path,
    val dependencies: List<TikzPreambleFile>,
    val paperWidths: List<TikzPaperWidth>,
)

/** Port of `core/src/tikz/TikzContextService.ts`. */
class TikzContextService(private val workspace: TikzWorkspace) {

    /** The context of [file]. [source] is its current text when the caller has it. */
    fun contextFor(file: Path, source: String? = null): TikzContext {
        val text = source ?: workspace.readText(file) ?: ""
        val ownPreamble = TikzTex.hasOwnPreamble(text)
        val rootFile = if (ownPreamble) file else rootOf(file)
        val rootText = when {
            ownPreamble -> text
            rootFile != null -> workspace.readText(rootFile) ?: ""
            else -> ""
        }
        val rootDir = (rootFile ?: file).toAbsolutePath().parent
        val start = TikzTex.documentStart(rootText)
        val preamble = if (start < 0) "" else rootText.substring(0, start).trimEnd(' ', '\t')

        val dependencies = mutableListOf<TikzPreambleFile>()
        val inlined = inline(preamble, rootDir, dependencies, mutableSetOf(file), 0)
        var context = if (ownPreamble) "" else inlined
        val ids = TikzValues.referenced("$inlined\n$text")
        if (ids.isNotEmpty()) {
            val definitions = TikzValues.definitions(ids, workspace.values(rootDir).first)
            context = "${context.trimEnd()}\n$definitions\n".removePrefix("\n")
        }
        return TikzContext(
            context = context,
            inlined = inlined,
            preamble = preamble,
            ownPreamble = ownPreamble,
            rootFile = rootFile,
            rootDir = rootDir,
            dependencies = dependencies,
            // Widths come from the preamble as written and from what it inputs.
            paperWidths = TikzPaperWidths.of(inlined),
        )
    }

    /** The document that a file without a preamble is part of. */
    private fun rootOf(file: Path): Path? {
        val found = workspace.rootFor(file)
        if (found != null && found != file) return found
        // A `.tikz` file is input by its own name, which the include closure does not follow: look for the name.
        val name = file.fileName.toString().replace(Regex("""\.(tex|tikz)$""", RegexOption.IGNORE_CASE), "")
        val roots = workspace.texFiles().filter { TikzTex.stripComments(workspace.readText(it) ?: "").contains("\\documentclass") }
        if (roots.size > 1) {
            val mention = Regex("""[{/]${Regex.escape(name)}(\.\w+)?\}""")
            for (root in roots) {
                for (included in workspace.includedFiles(root)) {
                    if (mention.containsMatchIn(TikzTex.stripComments(workspace.readText(included) ?: ""))) return root
                }
            }
        }
        val root = workspace.rootDocument()
        return if (root == file) null else root
    }

    /** A file of the project that TeX would find under [name], read from the folder TeX runs in. */
    private fun local(rootDir: Path, name: String, extensions: List<String>): TikzPreambleFile? {
        for (extension in extensions) {
            val file = try {
                rootDir.resolve(name + extension).normalize()
            } catch (_: java.nio.file.InvalidPathException) {
                return null
            }
            if (!workspace.inProject(file) || !Files.isRegularFile(file)) continue
            val content = workspace.readText(file) ?: continue
            return TikzPreambleFile(file, content)
        }
        return null
    }

    /**
     * [text] with each `\input` of a file that defines something replaced by that file, and the definitions of
     * each local package added after it.
     */
    private fun inline(text: String, rootDir: Path, dependencies: MutableList<TikzPreambleFile>, visited: MutableSet<Path>, depth: Int): String {
        if (depth > MAX_DEPTH) return text
        val code = TikzTex.stripComments(text)
        val inputs = LinkedHashMap<String, String>()
        for (match in INPUT.findAll(code)) {
            val name = match.groupValues[1].trim()
            val extensions = if (Regex("""\.\w+$""").containsMatchIn(name)) listOf("") else listOf(".tex", "")
            val found = local(rootDir, name, extensions) ?: continue
            if (!visited.add(found.file)) continue
            dependencies.add(found)
            val inner = inline(found.content, rootDir, dependencies, visited, depth + 1)
            if (TikzTex.collectDefinitions(inner).isNotEmpty()) inputs[match.value] = inner
        }
        val packages = mutableListOf<String>()
        for (match in PACKAGE.findAll(code)) {
            for (name in match.groupValues[1].split(',')) {
                val found = local(rootDir, name.trim(), listOf(".sty")) ?: continue
                if (!visited.add(found.file)) continue
                dependencies.add(found)
                val inner = inline(found.content, rootDir, dependencies, visited, depth + 1)
                val definitions = TikzTex.collectDefinitions(inner).map { it.text }
                val loads = PACKAGE.findAll(TikzTex.stripComments(inner)).map { it.value }.toList()
                if (definitions.isNotEmpty()) {
                    packages.addAll(loads)
                    packages.addAll(definitions)
                }
            }
        }
        var out = text
        for ((written, content) in inputs) out = out.replaceFirst(written, content.trimEnd())
        if (packages.isNotEmpty()) out = "${out.trimEnd()}\n\\makeatletter\n${packages.joinToString("\n")}\n\\makeatother\n"
        return out
    }

    private companion object {
        val INPUT = Regex("""\\(?:input|include)\s*\{([^{}]+)\}""")
        val PACKAGE = Regex("""\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}""")
        const val MAX_DEPTH = 8
    }
}
