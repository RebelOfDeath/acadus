package com.jetbrains.acadus.engine.runformat

import com.jetbrains.acadus.engine.CsvSelector
import com.jetbrains.acadus.engine.JsonSelector
import com.jetbrains.acadus.engine.UnsupportedFormatException
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind

/**
 * The output hash of one artifact (`docs/run-format.md`, "Outputs hash"): the hash of the file's
 * bytes for a figure or a value without a selector, the hash of the UTF-8 bytes of the formatted
 * value for a value with one. Null when the file does not exist, when the selector finds nothing,
 * and when the format is outside the set the run format fixes.
 */
object OutputHash {

    /** The text of a value file as a selector reads it: UTF-8, with invalid bytes as U+FFFD. */
    fun text(bytes: ByteArray): String = String(bytes, Charsets.UTF_8)

    /** The text a selector extracts from [content]: a `csv:` prefix picks the CSV selector, anything else the JSON selector. */
    fun extract(content: String, selector: String): String? =
        if (selector.startsWith("csv:")) CsvSelector.extract(content, selector) else JsonSelector.extract(content, selector)

    /** The formatted value of [artifact] in the file with [bytes], or null when it has no selector or the selector finds nothing. */
    fun formattedValue(artifact: ArtifactDecl, bytes: ByteArray): String? {
        if (artifact.kind != ArtifactKind.VALUE || artifact.selector == null) return null
        val extracted = extract(text(bytes), artifact.selector) ?: return null
        return JsonSelector.formatValue(extracted, artifact.format)
    }

    /** The hash of [artifact] from the bytes of its file, or null when there is none to compute. */
    fun of(artifact: ArtifactDecl, bytes: ByteArray?): String? {
        if (bytes == null) return null
        if (artifact.kind == ArtifactKind.VALUE && artifact.selector != null) {
            val extracted = extract(text(bytes), artifact.selector) ?: return null
            val formatted = try {
                JsonSelector.formatValueStrict(extracted, artifact.format)
            } catch (_: UnsupportedFormatException) {
                return null
            }
            return sha256Hash(formatted.toByteArray(Charsets.UTF_8))
        }
        return sha256Hash(bytes)
    }
}
