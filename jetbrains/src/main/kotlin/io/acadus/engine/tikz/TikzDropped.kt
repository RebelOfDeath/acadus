package io.acadus.engine.tikz

import java.io.IOException
import java.net.URI
import java.nio.file.Path

/** What a URI dropped onto a diagram may name. A URI from a page is untrusted. Port of `extension/src/tikz/dropped.ts`. */
sealed interface TikzDropped {
    data class Image(val name: String, val file: Path) : TikzDropped
    data class Refused(val reason: String) : TikzDropped

    companion object {
        private val IMAGE_FILE = Regex("""\.(png|jpe?g|pdf|svg)$""", RegexOption.IGNORE_CASE)

        /** The image that [text] names, when it is a file inside [root], as written and after following every link. */
        fun resolve(text: String, root: Path): TikzDropped {
            val written = try {
                val uri = URI(text)
                if (!"file".equals(uri.scheme, ignoreCase = true)) null else Path.of(uri).normalize()
            } catch (_: Exception) {
                null
            }
            val fileName = written?.fileName ?: return Refused("What was dropped is not a file of this project.")
            val name = fileName.toString()
            if (!IMAGE_FILE.containsMatchIn(name)) return Refused("$name is not a PNG, JPG, PDF or SVG file.")
            val outside = Refused("$name is outside the project. Add it with the image button.")
            val folder = root.toAbsolutePath().normalize()
            if (!written.startsWith(folder)) return outside
            return try {
                val file = written.toRealPath()
                if (file.startsWith(folder.toRealPath())) Image(name, file) else outside
            } catch (_: IOException) {
                Refused("$name could not be found.")
            }
        }
    }
}
