package io.acadus.engine.slides

import io.acadus.engine.tikz.TikzCancel
import io.acadus.engine.tikz.TikzIo
import io.acadus.engine.tikz.TikzTex
import io.acadus.engine.tikz.TikzWorkspace
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.io.IOException
import java.nio.file.Files
import java.nio.file.InvalidPathException
import java.nio.file.LinkOption
import java.nio.file.Path
import java.text.Normalizer
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap

/** Something about templates that a person can act on. */
class SlideTemplateRefused(override val message: String) : RuntimeException(message)

data class SlideTemplate(
    val id: String,
    val name: String,
    val description: String,
    val origin: Origin,
    /** A `data:` URL. */
    val preview: String?,
    /** Style files that neither its folder nor this TeX installation has. Empty when that cannot be told. */
    val missing: List<String>,
    /** What to install for them: the TeX Live package where that is known, else the file. */
    val missingPackages: List<String>,
    /** The same in sentences, with the TeX Live package that has a file when that is known. */
    val warnings: List<String>,
) {
    enum class Origin(val id: String) { BUILT_IN("built-in"), PROJECT("project"), PERSONAL("personal") }
}

/**
 * Templates for decks: those that come with Acadus, those of the project in `.acadus/slide-templates`, and the
 * person's own in `~/.acadus/slide-templates`. One is a folder with `main.tex`, and optionally `template.json`,
 * `preview.png` and the styles, images and fonts it needs. Nothing in a folder is trusted: only plain files inside it
 * are read, and links are left out. Port of `core/src/slides/SlideTemplateService.ts`.
 *
 * @param draw the first page of a document as a PNG, for a template without a picture. Null when it does not compile.
 */
class SlideTemplateService(
    private val workspace: TikzWorkspace,
    private val home: Path = Path.of(System.getProperty("user.home")),
    private val draw: (file: Path, source: String) -> ByteArray? = { _, _ -> null },
) {
    private val installed: MutableSet<String> = ConcurrentHashMap.newKeySet()

    /** A style file a template loads, and the TeX Live package that has it when that is known. */
    private class Needed(val file: String, val source: String?)

    private class Info(val name: String?, val description: String?, val packages: List<Needed>)

    /** A file of a template: [name] is relative to its folder, with `/`. */
    private class TemplateFile(val name: String, val data: ByteArray)

    /** The files of a template, on disk or in the plugin. */
    private interface Folder {
        /** Names of the files directly in it. */
        fun names(): Set<String>

        /** A plain file directly in it. */
        fun read(name: String): ByteArray?

        /** Every file that may be copied, except [INFO] and [PREVIEW]. */
        fun files(): List<TemplateFile>
    }

    private class DiskFolder(private val path: Path, private val notes: MutableList<String> = mutableListOf()) : Folder {
        override fun names() = entries(path).map { it.fileName.toString() }.toSet()

        override fun read(name: String) = plain(path.resolve(name))

        override fun files(): List<TemplateFile> {
            val files = mutableListOf<TemplateFile>()
            var bytes = 0L
            fun visit(folder: Path, prefix: String, depth: Int) {
                for (entry in entries(folder)) {
                    val fileName = entry.fileName.toString()
                    if (fileName.startsWith(".")) continue
                    val name = prefix + fileName
                    when {
                        Files.isSymbolicLink(entry) -> notes.add("$name is a link and was left out.")
                        Files.isDirectory(entry, LinkOption.NOFOLLOW_LINKS) -> if (depth < MAX_DEPTH) visit(entry, "$name/", depth + 1)
                        !COPIED.containsMatchIn(fileName) || name in OWN || name == INFO || name == PREVIEW -> Unit
                        Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS) -> {
                            bytes += Files.size(entry)
                            if (files.size >= MAX_FILES || bytes > MAX_BYTES) {
                                throw SlideTemplateRefused(
                                    "This folder has more than $MAX_FILES files or ${MAX_BYTES / 1024 / 1024} MB, so it is not used as a template.",
                                )
                            }
                            files.add(TemplateFile(name, Files.readAllBytes(entry)))
                        }
                    }
                }
            }
            visit(path, "", 0)
            return files
        }
    }

    /** `resources/slide-templates`, written by `scripts/sync-slide-templates.py`. */
    private class BuiltInFolder(id: String, private val listed: List<String>) : Folder {
        private val base = "$RESOURCES/$id/"

        override fun names() = listed.filter { '/' !in it }.toSet()

        override fun read(name: String) = if (name in listed) resource(base + name) else null

        override fun files() = listed.filter { it != INFO && it != PREVIEW }.map { TemplateFile(it, resource(base + it)!!) }
    }

    private class Found(val id: String, val origin: SlideTemplate.Origin, val folder: Folder)

    /** The folder that holds the templates of the project or of the person. */
    private fun folderOf(inProject: Boolean): Path =
        (if (inProject) workspace.root else home).resolve(".acadus").resolve("slide-templates")

    /** One of the project hides a personal one with the same id, and that one a built-in one. */
    private fun find(): List<Found> {
        val found = LinkedHashMap<String, Found>()
        for ((inProject, origin) in listOf(true to SlideTemplate.Origin.PROJECT, false to SlideTemplate.Origin.PERSONAL)) {
            val parent = folderOf(inProject)
            if (inProject && !workspace.inProject(parent)) continue
            for (folder in entries(parent)) {
                val id = folder.fileName.toString()
                if (!ID.matches(id) || id in found || !Files.isDirectory(folder, LinkOption.NOFOLLOW_LINKS)) continue
                if (plain(folder.resolve(MAIN)) != null) found[id] = Found(id, origin, DiskFolder(folder))
            }
        }
        for ((id, files) in builtIn) found.putIfAbsent(id, Found(id, SlideTemplate.Origin.BUILT_IN, BuiltInFolder(id, files)))
        return found.values.toList()
    }

    fun list(): List<SlideTemplate> {
        val read = find().map { found ->
            val info = info(found.folder)
            val known = info.packages.associateByTo(LinkedHashMap()) { it.file }
            ThemePart.neededFiles(text(found.folder.read(MAIN))).forEach { known.putIfAbsent(it, Needed(it, null)) }
            val own = found.folder.names() + OWN
            Triple(found, info, known.values.filter { it.file !in own })
        }
        val missing = missing(read.flatMap { it.third })
        return read.map { (found, info, needed) ->
            val lacking = needed.filter { it.file in missing }
            SlideTemplate(
                found.id, info.name ?: found.id, info.description.orEmpty(), found.origin,
                found.folder.read(PREVIEW)?.let { "data:image/png;base64," + Base64.getEncoder().encodeToString(it) },
                lacking.map { it.file },
                lacking.map { it.source ?: it.file },
                lacking.map { need ->
                    "The template needs ${need.file}, which this TeX installation does not have." +
                        need.source?.let { " It is in the package $it." }.orEmpty()
                },
            )
        }
    }

    private fun get(id: String): Found = find().let { all ->
        all.firstOrNull { it.id == id }
            ?: throw SlideTemplateRefused("There is no template $id. The templates are ${all.joinToString(", ") { it.id }}.")
    }

    private fun info(folder: Folder): Info {
        fun words(value: JsonElement?, length: Int): String? =
            (value as? JsonPrimitive)?.takeIf { it.isString }?.content?.replace(Regex("""\s+"""), " ")?.trim()?.take(length)?.ifEmpty { null }
        // A template without a readable description still works.
        val read = try {
            folder.read(INFO)?.let { Json.parseToJsonElement(text(it)) as? JsonObject }
        } catch (_: IllegalArgumentException) {
            null
        } ?: return Info(null, null, emptyList())
        val packages = (read["packages"] as? JsonArray).orEmpty().mapNotNull { entry ->
            val file = ((entry as? JsonObject)?.get("file") ?: entry as? JsonPrimitive).let { (it as? JsonPrimitive)?.contentOrNull }
            if (file == null || !PACKAGE_FILE.matches(file)) null
            else Needed(if (EXTENSION.containsMatchIn(file)) file else "$file.sty", words((entry as? JsonObject)?.get("package"), 80))
        }
        return Info(words(read["name"], 80), words(read["description"], 400), packages)
    }

    /** Which of these files TeX does not find. None when `kpsewhich` cannot be asked. */
    private fun missing(needed: List<Needed>): Set<String> {
        val asked = needed.map { it.file }.distinct().filter { it !in installed }
        if (asked.isEmpty()) return emptySet()
        // Not in the project, whose own styles are not beside every new deck.
        val result = workspace.processes.run(listOf("kpsewhich") + asked, home, emptyMap(), 15_000, TikzCancel())
        if (result.startError || result.timedOut || result.cancelled) return emptySet()
        result.stdout.lines().filter { it.isNotBlank() }.forEach { installed.add(it.trim().replace('\\', '/').substringAfterLast('/')) }
        return asked.filter { it !in installed }.toSet()
    }

    // ---- New decks

    /** The styles, images and fonts that were written beside a deck, and what is missing to compile it. */
    class Written(val file: Path, val copied: List<Path>, val warnings: List<String>)

    /**
     * Writes a new deck from a template, with its styles, images and fonts beside it. Nothing is overwritten: when a
     * different file is in the way, nothing at all is written. [title] is LaTeX text.
     */
    fun create(id: String, file: Path, title: String? = null): Written {
        val template = get(id)
        val files = template.folder.files()
        val main = files.firstOrNull { it.name == MAIN } ?: throw SlideTemplateRefused("The template $id has no $MAIN.")
        if (!workspace.inProject(file)) throw SlideTemplateRefused("${file.fileName} is outside the project.")
        if (Files.exists(file, LinkOption.NOFOLLOW_LINKS)) throw SlideTemplateRefused("${file.fileName} exists already.")
        var source = text(main.data)
        if (title != null) source = withTitle(source, title)
        source = withValues(source, file.parent)
        val copied = write(plan(files - main, file.parent))
        Files.createDirectories(file.parent)
        if (!TikzIo.createExclusive(file, source.toByteArray())) throw SlideTemplateRefused("${file.fileName} exists already.")
        if ("acadus.sty" in ThemePart.neededFiles(source)) resource("/latex/acadus.sty")?.let { TikzIo.createExclusive(file.resolveSibling("acadus.sty"), it) }
        return Written(file, copied, warnings(id))
    }

    private fun warnings(id: String) = list().firstOrNull { it.id == id }?.warnings.orEmpty()

    /** [source] with the argument of `\title` replaced by LaTeX text. */
    private fun withTitle(source: String, title: String): String {
        if (TikzTex.groupEnd("{$title}", 0) != title.length + 2) throw SlideTemplateRefused("The title has unbalanced braces.")
        val found = TITLE.find(source) ?: return source
        val end = TikzTex.groupEnd(source, found.range.last + 1) ?: return source
        return source.replaceRange(found.range.first, end, "\\title{$title}")
    }

    /** `acadus.sty` looks for the values beside the document and one folder up. Any other place is written out. */
    private fun withValues(source: String, folder: Path): String {
        val values = workspace.valuesFiles(folder).firstOrNull() ?: return source
        val relative = try {
            folder.toAbsolutePath().normalize().relativize(values.toAbsolutePath().normalize()).toString().replace('\\', '/')
        } catch (_: IllegalArgumentException) {
            return source
        }
        if (relative == "acadus-values.tex" || relative == "../acadus-values.tex" || !PLAIN_PATH.matches(relative)) return source
        return LOADS_ACADUS.replaceFirst(source, Regex.escapeReplacement("\\usepackage{acadus}\n\\InputIfFileExists{$relative}{}{}"))
    }

    /** The files that have to be written to [folder]. One that is there with the same content is used as it is. */
    private fun plan(files: List<TemplateFile>, folder: Path): List<Pair<Path, ByteArray>> {
        val wanted = mutableListOf<Pair<Path, ByteArray>>()
        val inTheWay = mutableListOf<String>()
        for (file in files) {
            val target = folder.resolve(file.name)
            when {
                !workspace.inProject(target) -> inTheWay.add(file.name)
                !Files.exists(target, LinkOption.NOFOLLOW_LINKS) -> wanted.add(target to file.data)
                plain(target)?.contentEquals(file.data) != true -> inTheWay.add(file.name)
            }
        }
        if (inTheWay.isNotEmpty()) {
            throw SlideTemplateRefused(
                "Other files with the names ${inTheWay.joinToString(", ")} are in this folder already. Nothing was written. Choose another folder.",
            )
        }
        return wanted
    }

    private fun write(files: List<Pair<Path, ByteArray>>): List<Path> = files.map { (target, data) ->
        Files.createDirectories(target.parent)
        if (!TikzIo.createExclusive(target, data)) throw IOException("${target.fileName} exists already.")
        target
    }

    // ---- The look of a deck

    class Applied(val source: String, val copied: List<Path>, val warnings: List<String>)

    /**
     * [source] with the look of a template: its theme part is replaced and nothing else. The styles and images the
     * theme needs are copied beside [file].
     */
    fun apply(id: String, file: Path, source: String): Applied {
        if (TikzTex.documentStart(source) < 0) {
            throw SlideTemplateRefused("This file has no preamble of its own. Apply the template to the file that inputs it.")
        }
        val files = get(id).folder.files()
        val theme = ThemePart.of(text(files.firstOrNull { it.name == MAIN }?.data))
        if (theme.isBlank()) throw SlideTemplateRefused("The template $id sets no theme, so there is nothing to apply.")
        val copied = write(plan(files.filter { it.name != MAIN && !DOCUMENT.containsMatchIn(it.name) }, file.parent))
        return Applied(ThemePart.replace(source, theme), copied, warnings(id))
    }

    // ---- Adding a template

    class Added(val template: SlideTemplate, /** What could not be taken along, in sentences. */ val notes: List<String>)

    /**
     * Adds a template from a folder, or from one `.tex` file with what it needs. An existing one is never replaced.
     * [source] is the text of that file when the caller has it.
     */
    fun add(from: Path, inProject: Boolean, name: String? = null, source: String? = null): Added {
        val notes = mutableListOf<String>()
        if (!Files.exists(from)) throw SlideTemplateRefused("$from does not exist.")
        val fromFolder = Files.isDirectory(from)
        val folder = if (fromFolder) from else from.parent
        val main: String
        val text: String
        val files: List<TemplateFile>
        if (fromFolder) {
            val all = DiskFolder(folder, notes).files()
            main = mainOf(all)
            text = text(all.first { it.name == main }.data)
            files = all.filter { it.name != main && it.name != MAIN }
        } else {
            main = from.fileName.toString()
            text = source ?: text(plain(from))
            files = neededBy(text, folder, main, notes)
        }
        if ("\\documentclass" !in TikzTex.stripComments(text) || TikzTex.documentStart(text) < 0) {
            throw SlideTemplateRefused("$main is not a whole document: it needs \\documentclass and \\begin{document}.")
        }
        val own = DiskFolder(folder)
        val info = if (fromFolder) info(own) else Info(null, null, emptyList())
        val title = name?.trim()?.ifEmpty { null } ?: info.name ?: from.fileName.toString().let { if (fromFolder) it else it.substringBeforeLast('.') }
        val target = freeFolder(inProject, folderName(title))
        if (inProject && !workspace.inProject(target)) throw SlideTemplateRefused("The template folder is outside the project.")
        val described = buildJsonObject {
            put("name", title)
            put("description", info.description.orEmpty())
            putJsonArray("packages") {
                for (need in info.packages) add(buildJsonObject {
                    put("file", need.file)
                    need.source?.let { put("package", it) }
                })
            }
        }
        val written = listOf(TemplateFile(MAIN, text.toByteArray()), TemplateFile(INFO, "${PRETTY.encodeToString(JsonObject.serializer(), described)}\n".toByteArray())) +
            files + listOfNotNull(if (fromFolder) own.read(PREVIEW)?.let { TemplateFile(PREVIEW, it) } else null)
        write(written.map { target.resolve(it.name) to it.data })
        if (written.none { it.name == PREVIEW }) draw(target.resolve(MAIN), text)?.let { TikzIo.writeAtomic(target.resolve(PREVIEW), it) }
        return Added(list().first { it.id == target.fileName.toString() }, notes)
    }

    private fun freeFolder(inProject: Boolean, id: String): Path {
        for (number in 1 until 1000) {
            val name = if (number == 1) id else "$id-$number"
            // Also not one of another origin, which would be hidden or would hide this one.
            val taken = name in builtIn || listOf(true, false).any { Files.exists(folderOf(it).resolve(name), LinkOption.NOFOLLOW_LINKS) }
            if (!taken) return folderOf(inProject).resolve(name)
        }
        throw SlideTemplateRefused("Too many templates have this name.")
    }

    private fun mainOf(files: List<TemplateFile>): String {
        if (files.any { it.name == MAIN }) return MAIN
        val whole = files.filter {
            '/' !in it.name && it.name.endsWith(".tex", ignoreCase = true) && "\\documentclass" in TikzTex.stripComments(text(it.data))
        }
        return whole.singleOrNull()?.name ?: throw SlideTemplateRefused(
            if (whole.isEmpty()) "This folder has no .tex file with \\documentclass."
            else "This folder has several documents (${whole.joinToString(", ") { it.name }}). Name the one to use main.tex, or add that file by itself.",
        )
    }

    /** What a document needs from its own folder: styles, inputs, images and fonts, followed through each file. */
    private fun neededBy(source: String, folder: Path, main: String, notes: MutableList<String>): List<TemplateFile> {
        val files = LinkedHashMap<String, TemplateFile>()
        var bytes = 0L

        fun take(name: String): TemplateFile? {
            val absolute = try {
                folder.resolve(name).normalize()
            } catch (_: InvalidPathException) {
                return null
            }
            if (absolute == folder.normalize()) return null
            val relative = folder.normalize().relativize(absolute).toString().replace('\\', '/')
            if (relative == main || relative in files || relative in OWN) return null
            if (!Files.exists(absolute, LinkOption.NOFOLLOW_LINKS) || Files.isDirectory(absolute, LinkOption.NOFOLLOW_LINKS)) return null
            if (relative.startsWith("../") || !Files.isRegularFile(absolute, LinkOption.NOFOLLOW_LINKS)) {
                val note = "$name is outside the folder of the deck or a link, so it was not copied."
                if (note !in notes) notes.add(note)
                return null
            }
            if (!COPIED.containsMatchIn(absolute.fileName.toString())) return null
            bytes += Files.size(absolute)
            if (files.size >= MAX_FILES || bytes > MAX_BYTES) throw SlideTemplateRefused("The files this deck needs are too large for a template.")
            return TemplateFile(relative, Files.readAllBytes(absolute)).also { files[relative] = it }
        }

        fun follow(text: String, depth: Int) {
            val code = TikzTex.stripComments(text)
            val names = ThemePart.neededFiles(code).toMutableList()
            for (match in INPUTS.findAll(code)) match.groupValues[1].trim().let { names.addAll(listOf(it, "$it.tex")) }
            for (match in BIBLIOGRAPHIES.findAll(code)) match.groupValues[1].split(',').forEach { names.addAll(listOf(it.trim(), "${it.trim()}.bib")) }
            val images = TikzTex.graphicsNames(code) + DECLARED_IMAGES.findAll(code).map { it.groupValues[1].trim() }
            for (image in images) {
                for (prefix in listOf("") + TikzTex.graphicsPaths("$source\n$code")) IMAGES.forEach { names.add("$prefix$image$it") }
            }
            for (name in names) {
                if (name.any { it == '\u0000' || it == '\\' || it == '#' }) continue
                val file = take(name) ?: continue
                if (depth < MAX_DEPTH && READ_ON.containsMatchIn(file.name)) follow(text(file.data), depth + 1)
            }
        }
        follow(source, 0)
        // Font files are named in too many ways to follow.
        val places = listOf("") + entries(folder).map { it.fileName.toString() }.filter { it.equals("fonts", ignoreCase = true) }
        for (place in places) {
            for (entry in entries(folder.resolve(place))) {
                val name = entry.fileName.toString()
                if (FONT.containsMatchIn(name)) take(if (place.isEmpty()) name else "$place/$name")
            }
        }
        return files.values.toList()
    }

    private companion object {
        const val RESOURCES = "/slide-templates"
        const val MAIN = "main.tex"
        const val INFO = "template.json"
        const val PREVIEW = "preview.png"
        const val MAX_FILES = 300
        const val MAX_DEPTH = 6
        const val MAX_BYTES = 60L * 1024 * 1024
        val ID = Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
        val COPIED = Regex(
            """(\.(tex|sty|cls|clo|def|cfg|ldf|fd|bib|bst|bbx|cbx|lbx|png|jpe?g|pdf|eps|svg|ttf|otf|pfb|tfm|enc|map|txt|md)|^(LICENSE|LICENCE|COPYING|NOTICE)(\.\w+)?)$""",
            RegexOption.IGNORE_CASE,
        )
        val FONT = Regex("""\.(ttf|otf|pfb|tfm|enc|map|fd)$""", RegexOption.IGNORE_CASE)
        val DOCUMENT = Regex("""\.(tex|bib|txt|md)$""", RegexOption.IGNORE_CASE)
        val READ_ON = Regex("""\.(tex|sty|cls|def|cfg)$""", RegexOption.IGNORE_CASE)
        val EXTENSION = Regex("""\.\w+$""")
        val PACKAGE_FILE = Regex("""\w[\w.+-]*""")
        val PLAIN_PATH = Regex("""[\w. -][\w./ -]*""")
        val TITLE = Regex("""^\\title\s*(?:\[[^\]]*\])?\s*(?=\{)""", RegexOption.MULTILINE)
        val LOADS_ACADUS = Regex("""^\\usepackage\{acadus\}$""", RegexOption.MULTILINE)
        val INPUTS = Regex("""\\(?:input|include|InputIfFileExists)\s*\{([^{}]+)\}""")
        val BIBLIOGRAPHIES = Regex("""\\(?:bibliography|addbibresource)\s*(?:\[[^\]]*\])?\{([^{}]+)\}""")
        val DECLARED_IMAGES = Regex("""\\pgfdeclareimage\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}\s*\{([^{}]+)\}""")
        val IMAGES = listOf("", ".pdf", ".png", ".jpg", ".jpeg", ".eps")

        /** Written beside a deck by Acadus itself. */
        val OWN = setOf("acadus.sty", "acadus-values.sty", "acadus-values.tex")

        val PRETTY = Json { prettyPrint = true; prettyPrintIndent = "  " }

        /** The files of each built-in template. */
        val builtIn: Map<String, List<String>> by lazy {
            val listed = resource("$RESOURCES/files.json") ?: return@lazy emptyMap()
            Json.parseToJsonElement(text(listed)).jsonObject.mapValues { (_, files) -> files.jsonArray.map { it.jsonPrimitive.content } }
        }

        fun resource(name: String): ByteArray? = SlideTemplateService::class.java.getResourceAsStream(name)?.use { it.readBytes() }

        fun text(data: ByteArray?): String = data?.toString(Charsets.UTF_8)?.replace("\r\n", "\n").orEmpty()

        /** What is in [folder], sorted. Empty when it cannot be read. */
        fun entries(folder: Path): List<Path> = try {
            Files.list(folder).use { files -> files.sorted().toList() }
        } catch (_: IOException) {
            emptyList()
        }

        /** The content of a file, unless it is a link, too large or not there. */
        fun plain(file: Path): ByteArray? =
            if (Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) && Files.size(file) <= MAX_BYTES) TikzIo.readBytes(file) else null

        fun folderName(name: String): String =
            Normalizer.normalize(name, Normalizer.Form.NFKD).replace(Regex("""[\u0300-\u036f]"""), "").lowercase()
                .replace(Regex("[^a-z0-9]+"), "-").trim('-').take(48).trimEnd('-').ifEmpty { "template" }
    }
}
