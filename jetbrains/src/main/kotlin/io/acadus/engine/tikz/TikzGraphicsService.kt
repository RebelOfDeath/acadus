package io.acadus.engine.tikz

import java.io.IOException
import java.nio.file.Files
import java.nio.file.InvalidPathException
import java.nio.file.LinkOption
import java.nio.file.Path
import java.security.MessageDigest
import java.text.Normalizer
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap

/** The drawable form of an image, as the page's `GraphicAsset`. */
sealed interface TikzAsset {
    data class Resolved(val mimeType: String, val dataBase64: String, val widthPt: Double, val heightPt: Double, val revision: String) : TikzAsset
    data object Missing : TikzAsset
    data class Unsupported(val reason: String) : TikzAsset

    /** Changes when the picture drawn for the name changes. */
    val stamp: String get() = when (this) {
        is Resolved -> revision
        is Missing -> "missing"
        is Unsupported -> "unsupported"
    }
}

sealed interface TikzImport {
    /** An image that is now a file of the project. [path] is what `\includegraphics` has to say. */
    data class Done(val path: String, val file: Path, val asset: TikzAsset, val note: String?) : TikzImport

    /** No program here turns this SVG into a PDF. The caller draws it to a PNG and imports that. */
    data object NeedsRaster : TikzImport
    data class Refused(val reason: String) : TikzImport
}

sealed interface TikzGraphicLocation {
    data class Found(val file: Path) : TikzGraphicLocation
    data object Missing : TikzGraphicLocation
    data class Unsupported(val reason: String) : TikzGraphicLocation
}

/** Port of `core/src/tikz/TikzGraphicsService.ts`. */
class TikzGraphicsService(private val workspace: TikzWorkspace, private val contexts: TikzContextService) {

    private val loaded = ConcurrentHashMap<Path, Pair<String, TikzAsset>>()

    /** The images [names] of the document [file], keyed by the name as given. */
    fun load(file: Path, names: List<String>, source: String? = null): Map<String, TikzAsset> {
        val context = contexts.contextFor(file, source)
        return names.distinct().associateWith { name ->
            when (val found = locateIn(context, name, source ?: "")) {
                is TikzGraphicLocation.Found -> asset(found.file)
                is TikzGraphicLocation.Missing -> TikzAsset.Missing
                is TikzGraphicLocation.Unsupported -> TikzAsset.Unsupported(found.reason)
            }
        }
    }

    /** The file TeX would read for [name] in the document [file]. */
    fun locate(file: Path, name: String, source: String? = null): TikzGraphicLocation =
        locateIn(contexts.contextFor(file, source), name, source ?: "")

    private fun prefixes(context: TikzContext, source: String): List<String> =
        TikzTex.graphicsPaths((listOf(context.inlined) + context.dependencies.map { it.content } + source).joinToString("\n"))

    private fun resolve(base: Path, vararg parts: String): Path? = try {
        parts.fold(base) { path, part -> path.resolve(part) }.normalize()
    } catch (_: InvalidPathException) {
        null
    }

    private fun locateIn(context: TikzContext, name: String, source: String): TikzGraphicLocation {
        val written = name.trim().replace(Regex("^\"(.*)\"$"), "$1")
        if (written.isEmpty() || written.any { it == '\u0000' || it == '\\' || it == '#' }) {
            return TikzGraphicLocation.Unsupported("The file name is not plain text, so it cannot be read here.")
        }
        val folders = listOf("") + prefixes(context, source)
        val extensions = if (KNOWN_EXTENSION.containsMatchIn(written)) listOf("") else SEARCH_EXTENSIONS
        for (extension in extensions) {
            for (folder in folders) {
                val candidate = resolve(context.rootDir, folder, written + extension) ?: continue
                if (!Files.isRegularFile(candidate)) continue
                return if (workspace.inProject(candidate)) TikzGraphicLocation.Found(candidate)
                else TikzGraphicLocation.Unsupported("The file is outside the project.")
            }
        }
        return TikzGraphicLocation.Missing
    }

    /** The drawable form of an image file, with the size TeX gives it. */
    private fun asset(file: Path): TikzAsset {
        return try {
            if (!Files.isRegularFile(file)) return TikzAsset.Missing
            val size = Files.size(file)
            if (size > MAX_IMAGE_BYTES) return TikzAsset.Unsupported(tooLarge(size))
            val sibling = file.resolveSibling(file.fileName.toString().replace(Regex("""\.[^.]+$"""), ".svg"))
            val hasSibling = sibling != file && Files.isRegularFile(sibling)
            val stamp = "${Files.getLastModifiedTime(file).toMillis()}:$size:" +
                if (hasSibling) "${Files.getLastModifiedTime(sibling).toMillis()}:${Files.size(sibling)}" else ":"
            loaded[file]?.let { if (it.first == stamp) return it.second }

            val data = Files.readAllBytes(file)
            val kind = TikzImageFormats.sniff(data)
                ?: return TikzAsset.Unsupported("This is not a PNG, JPG, PDF or EPS image.")
            if (kind == TikzImageFormats.Kind.SVG) {
                return TikzAsset.Unsupported("TeX cannot include an SVG file. Add it here again to convert it to PDF.")
            }
            val drawnSibling = if (hasSibling && workspace.inProject(sibling)) {
                sibling to (Files.getLastModifiedTime(sibling) >= Files.getLastModifiedTime(file))
            } else null
            val asset = drawable(file, kind, data, drawnSibling)
            // A failed conversion is tried again: the program may have been installed since.
            if (asset is TikzAsset.Resolved) loaded[file] = stamp to asset
            asset
        } catch (_: IOException) {
            TikzAsset.Missing
        }
    }

    private fun drawable(file: Path, kind: TikzImageFormats.Kind, data: ByteArray, sibling: Pair<Path, Boolean>?): TikzAsset {
        var size = TikzImageFormats.naturalSize(kind, data)
        fun resolved(mimeType: String, bytes: ByteArray, found: TikzImageFormats.Size) = TikzAsset.Resolved(
            mimeType,
            Base64.getEncoder().encodeToString(bytes),
            found.widthPt,
            found.heightPt,
            sha(data, if (bytes === data) ByteArray(0) else bytes).substring(0, 16),
        )

        if (kind == TikzImageFormats.Kind.PNG || kind == TikzImageFormats.Kind.JPG) {
            val natural = size ?: return TikzAsset.Unsupported("The image file is damaged.")
            return resolved(if (kind == TikzImageFormats.Kind.PNG) "image/png" else "image/jpeg", data, natural)
        }
        var svg = if (sibling?.second == true) TikzIo.readBytes(sibling.first) else converted(file, kind, data)
        // An older sibling still draws the file when nothing here can convert it.
        if (svg == null && sibling != null) svg = TikzIo.readBytes(sibling.first)
        if (svg == null) {
            return TikzAsset.Unsupported(
                if (kind == TikzImageFormats.Kind.PDF) "Drawing a PDF needs pdftocairo (poppler) or dvisvgm. TeX still includes it."
                else "Drawing an EPS file needs dvisvgm with Ghostscript. TeX still includes it.",
            )
        }
        size = size ?: TikzImageFormats.svgSize(svg.toString(Charsets.UTF_8))
        val natural = size ?: return TikzAsset.Unsupported("The size of the image is unknown.")
        return resolved("image/svg+xml", svg, natural)
    }

    private fun run(argv: List<String>, cwd: Path): Boolean =
        workspace.processes.run(argv, cwd, emptyMap(), CONVERT_TIMEOUT_MS, TikzCancel()).succeeded

    /** An SVG of a PDF or EPS file, kept in the cache folder under the hash of the file. */
    private fun converted(file: Path, kind: TikzImageFormats.Kind, data: ByteArray): ByteArray? {
        val cached = workspace.cacheDir.resolve("graphics").resolve("${sha(data)}.svg")
        TikzIo.readBytes(cached)?.let { return it }
        val dir = Files.createTempDirectory("acadus-tikz-image-")
        try {
            val out = dir.resolve("image.svg")
            val commands = if (kind == TikzImageFormats.Kind.PDF) {
                listOf(
                    listOf("pdftocairo", "-svg", "-f", "1", "-l", "1", file.toString(), out.toString()),
                    listOf("dvisvgm", "--pdf", "--no-fonts", "--output=$out", file.toString()),
                )
            } else {
                listOf(listOf("dvisvgm", "--eps", "--no-fonts", "--output=$out", file.toString()))
            }
            for (argv in commands) {
                if (!run(argv, dir)) continue
                val svg = TikzIo.readBytes(out) ?: continue
                TikzIo.writeAtomic(cached, svg)
                return svg
            }
            return null
        } finally {
            TikzIo.deleteRecursively(dir)
        }
    }

    /** The folder new figures of the document go to: near the root document, inside the project. */
    fun figuresFolder(file: Path, source: String? = null): Path =
        figuresFolderIn(contexts.contextFor(file, source), source ?: "")

    private fun figuresFolderIn(context: TikzContext, source: String): Path {
        for (prefix in prefixes(context, source)) {
            val folder = resolve(context.rootDir, prefix) ?: continue
            if (workspace.inProject(folder)) return folder
        }
        for (name in FIGURE_FOLDERS) {
            val folder = context.rootDir.resolve(name)
            if (Files.isDirectory(folder) && workspace.inProject(folder)) return folder
        }
        return context.rootDir.resolve("figures")
    }

    /**
     * Stores an image in the project's figures folder. An identical file is used again, a different one is never
     * overwritten. The type is read from the bytes: the name only suggests a name.
     */
    fun importImage(file: Path, name: String, data: ByteArray, source: String? = null): TikzImport {
        if (data.size > MAX_IMAGE_BYTES) return TikzImport.Refused(tooLarge(data.size.toLong()))
        val kind = TikzImageFormats.sniff(data)
        if (kind == null || kind == TikzImageFormats.Kind.EPS) return TikzImport.Refused("Only PNG, JPG, PDF and SVG images can be added.")
        if (kind == TikzImageFormats.Kind.SVG) {
            val external = TikzImageFormats.externalReference(data.toString(Charsets.UTF_8))
            if (external != null) {
                return TikzImport.Refused("This SVG refers to something outside itself (${external.take(80)}), so it was not added.")
            }
        } else if (kind != TikzImageFormats.Kind.PDF && TikzImageFormats.naturalSize(kind, data) == null) {
            return TikzImport.Refused("The image file is damaged.")
        }

        val context = contexts.contextFor(file, source)
        val folder = figuresFolderIn(context, source ?: "")
        if (!workspace.inProject(folder)) return TikzImport.Refused("The figures folder is outside the project.")

        var pdf: ByteArray? = null
        if (kind == TikzImageFormats.Kind.SVG) pdf = svgToPdf(data) ?: return TikzImport.NeedsRaster
        val stored = store(folder, sanitizeImageName(name), kind, data, pdf)
            ?: return TikzImport.Refused("The image could not be written. Too many files have this name.")

        return TikzImport.Done(
            path = texName(context, stored, source ?: ""),
            file = stored,
            asset = asset(stored),
            note = if (kind == TikzImageFormats.Kind.SVG) "The SVG was converted to PDF for TeX. The SVG is kept next to it." else null,
        )
    }

    /** Writes the image (and, for SVG, its PDF) under the first free name, and returns the file TeX reads. */
    private fun store(folder: Path, stem: String, kind: TikzImageFormats.Kind, data: ByteArray, pdf: ByteArray?): Path? {
        Files.createDirectories(folder)
        for (number in 1..200) {
            val name = if (number == 1) stem else "$stem-$number"
            val given = folder.resolve("$name.${kind.extension}")
            val read = if (pdf != null) folder.resolve("$name.pdf") else given
            if (Files.exists(given, LinkOption.NOFOLLOW_LINKS)) {
                if (!Files.isRegularFile(given, LinkOption.NOFOLLOW_LINKS) || !Files.readAllBytes(given).contentEquals(data)) continue
                // The same SVG: keep its PDF, or write the one that is missing.
                if (pdf != null && !Files.exists(read, LinkOption.NOFOLLOW_LINKS) && !TikzIo.createExclusive(read, pdf)) continue
                return read
            }
            if (pdf != null && Files.exists(read, LinkOption.NOFOLLOW_LINKS)) continue
            // The PDF first: an SVG that is at least as new as its PDF is what gets drawn.
            if (pdf != null && !TikzIo.createExclusive(read, pdf)) continue
            if (!TikzIo.createExclusive(given, data)) continue
            return read
        }
        return null
    }

    private fun svgToPdf(svg: ByteArray): ByteArray? {
        val dir = Files.createTempDirectory("acadus-tikz-svg-")
        try {
            val input = dir.resolve("image.svg")
            val out = dir.resolve("image.pdf")
            Files.write(input, svg)
            for (argv in listOf(
                listOf("rsvg-convert", "-f", "pdf", "-o", out.toString(), input.toString()),
                listOf("inkscape", input.toString(), "--export-type=pdf", "--export-filename=$out"),
                listOf("cairosvg", input.toString(), "-o", out.toString()),
            )) {
                if (!run(argv, dir)) continue
                TikzIo.readBytes(out)?.let { return it }
            }
            return null
        } finally {
            TikzIo.deleteRecursively(dir)
        }
    }

    /** What `\includegraphics` has to say to read [file]. */
    private fun texName(context: TikzContext, file: Path, source: String): String {
        fun posix(from: Path): String = from.relativize(file).toString().replace('\\', '/')
        for (prefix in prefixes(context, source)) {
            val folder = resolve(context.rootDir, prefix) ?: continue
            val short = posix(folder)
            if (short.startsWith("..")) continue
            val found = locateIn(context, short, source)
            if (found is TikzGraphicLocation.Found && found.file == file) return short
        }
        return posix(context.rootDir)
    }

    companion object {
        /** The largest image that is imported or loaded. */
        const val MAX_IMAGE_BYTES = 20 * 1024 * 1024
        private const val CONVERT_TIMEOUT_MS = 30_000L

        /** pdfTeX's `\Gin@extensions`, in the order it tries them. */
        private val SEARCH_EXTENSIONS = listOf(
            ".pdf", ".png", ".jpg", ".mps", ".jpeg", ".jbig2", ".jb2", ".PDF", ".PNG", ".JPG", ".JPEG", ".eps",
        )
        private val KNOWN_EXTENSION = Regex("""\.(pdf|png|jpg|jpeg|mps|jbig2|jb2|eps|ps|svg|gif|tif|tiff|bmp|webp)$""", RegexOption.IGNORE_CASE)
        private val FIGURE_FOLDERS = listOf("figures", "figs", "images", "img")

        fun sha(vararg parts: ByteArray): String {
            val digest = MessageDigest.getInstance("SHA-256")
            parts.forEach { digest.update(it) }
            return digest.digest().joinToString("") { "%02x".format(it) }
        }

        private fun tooLarge(bytes: Long): String {
            val mb = { n: Long -> Math.round(n / (1024.0 * 1024.0)) }
            return "The image is ${mb(bytes)} MB. Images up to ${mb(MAX_IMAGE_BYTES.toLong())} MB can be used."
        }

        private val COMBINING = Regex("""[\u0300-\u036f]""")
        private val UNSAFE = Regex("[^A-Za-z0-9_-]+")
        private val RESERVED = Regex("""con|prn|aux|nul|com\d|lpt\d""", RegexOption.IGNORE_CASE)

        /** A file name TeX reads without quoting, on every system. */
        fun sanitizeImageName(name: String): String {
            val base = name.replace('\\', '/').substringAfterLast('/')
            val stem = Normalizer.normalize(base.replace(Regex("""\.[A-Za-z0-9]{1,5}$"""), ""), Normalizer.Form.NFKD)
                .replace(COMBINING, "")
                .replace(UNSAFE, "-")
                .trim('-')
                .take(64)
            if (stem.isEmpty()) return "image"
            return if (RESERVED.matches(stem)) "image-$stem" else stem
        }
    }
}
