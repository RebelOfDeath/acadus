package com.jetbrains.acadus.engine.kb

/** One `[[upstreams]]` entry of an `acadus-kb.toml`: a hosted knowledge base (`url`) or a local folder (`path`). */
data class KbUpstream(val name: String, val url: String? = null, val path: String? = null, val tokenEnv: String? = null) {
    /** What the entry points at, for display. */
    val source: String get() = url ?: path.orEmpty()
}

/**
 * Reads and edits the `[[upstreams]]` tables of an `acadus-kb.toml` as text. acadus-kb has no
 * command that adds a subscription (`acadus-kb upstreams` only lists them), so the plugin edits
 * the file itself, and edits as little as possible: an entry is appended or its lines removed,
 * and every comment and other line stays as the user wrote it. The caller checks the result with
 * `acadus-kb upstreams`, which parses the whole file the way every other command does, and
 * restores the original text if acadus-kb rejects it.
 */
object KbUpstreams {

    /** acadus-kb's rule for a layer name: it names a folder and a SQL schema. */
    private val NAME = Regex("[a-z0-9][a-z0-9_-]{0,39}")
    private val RESERVED = setOf("local", "all")

    private val ARRAY_HEADER = Regex("""^\s*\[\[\s*upstreams\s*]]\s*(#.*)?$""")
    private val ANY_HEADER = Regex("""^\s*\[\[?\s*[A-Za-z0-9_."' -]+\s*]]?\s*(#.*)?$""")
    private val STRING_VALUE = Regex("""^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\s*(#.*)?$""")

    fun isValidName(name: String): Boolean = NAME.matches(name) && name !in RESERVED

    /** The entries of [toml], in file order. Entries it cannot read as plain string values are skipped. */
    fun parse(toml: String): List<KbUpstream> = blocks(toml.split("\n")).mapNotNull { block ->
        val values = values(block)
        val name = values["name"] ?: return@mapNotNull null
        KbUpstream(name, values["url"]?.ifBlank { null }, values["path"]?.ifBlank { null }, values["token_env"]?.ifBlank { null })
    }

    /** [toml] with [upstream] appended as a new `[[upstreams]]` table. */
    fun add(toml: String, upstream: KbUpstream): String {
        require(isValidName(upstream.name)) { "'${upstream.name}' is not a valid upstream name" }
        val body = buildString {
            append("[[upstreams]]\n")
            append("name = ").append(quote(upstream.name)).append('\n')
            upstream.url?.let { append("url = ").append(quote(it)).append('\n') }
            upstream.path?.let { append("path = ").append(quote(it)).append('\n') }
            upstream.tokenEnv?.let { append("token_env = ").append(quote(it)).append('\n') }
        }
        val head = when {
            toml.isEmpty() -> ""
            toml.endsWith("\n\n") -> toml
            toml.endsWith("\n") -> toml + "\n"
            else -> toml + "\n\n"
        }
        return head + body
    }

    /** [toml] without the `[[upstreams]]` table named [name]; unchanged when there is none. */
    fun remove(toml: String, name: String): String {
        val lines = toml.split("\n")
        val block = blocks(lines).firstOrNull { values(it)["name"] == name } ?: return toml
        val before = lines.subList(0, block.start).toMutableList()
        val after = lines.subList(block.end, lines.size).toMutableList()
        val result = if (after.all { it.isBlank() }) {
            // Removed from the end of the file: it still ends with one newline.
            while (before.isNotEmpty() && before.last().isBlank()) before.removeAt(before.size - 1)
            if (before.isEmpty()) before else before + ""
        } else {
            // Comments above the next table are its own, and one blank line stays between the neighbours.
            if (before.isNotEmpty() && before.last().isBlank() && after.first().isBlank()) before.removeAt(before.size - 1)
            before + after
        }
        return result.joinToString("\n")
    }

    /** A valid layer name for the hosted knowledge base [slug] that is not in [taken]. */
    fun nameFor(slug: String, taken: Set<String>): String {
        val base = slug.lowercase().replace(Regex("[^a-z0-9_-]"), "-").trim('-', '_').take(36).ifEmpty { "kb" }
            .let { if (isValidName(it)) it else "kb-$it" }
        if (base !in taken) return base
        return (2..999).map { "$base-$it" }.first { it !in taken }
    }

    private data class Block(val start: Int, val end: Int, val lines: List<String>)

    /**
     * The `[[upstreams]]` tables: from the header line to the last line of its values. Blank lines
     * and comments just before the next header (or the end of the file) are not part of the table:
     * a comment there describes what follows.
     */
    private fun blocks(lines: List<String>): List<Block> {
        val out = mutableListOf<Block>()
        var i = 0
        while (i < lines.size) {
            if (ARRAY_HEADER.matches(lines[i])) {
                var j = i + 1
                while (j < lines.size && !ANY_HEADER.matches(lines[j])) j++
                var end = j
                while (end - 1 > i && (lines[end - 1].isBlank() || lines[end - 1].trimStart().startsWith("#"))) end--
                out += Block(i, end, lines.subList(i, end))
                i = j
            } else i++
        }
        return out
    }

    private fun values(block: Block): Map<String, String> = block.lines.drop(1).mapNotNull { line ->
        STRING_VALUE.find(line)?.let { m -> m.groupValues[1] to (m.groups[2]?.value?.let(::unescape) ?: m.groupValues[3]) }
    }.toMap()

    private fun quote(value: String): String = "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

    private fun unescape(value: String): String = value.replace("\\\"", "\"").replace("\\\\", "\\")
}
