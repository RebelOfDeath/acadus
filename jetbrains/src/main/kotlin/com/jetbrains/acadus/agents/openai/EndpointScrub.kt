package com.jetbrains.acadus.agents.openai

import java.net.URI
import java.net.URLDecoder

/**
 * What may be shown of an endpoint and its key. A base URL can hold a secret (a gateway may put a
 * token in the path), so nothing the engine puts in a message, an event or a job record shows more
 * than the scheme, host and port. The same rules as `public_endpoint` and `scrub_url` in acadus-kb.
 */
internal object EndpointScrub {

    private val plainSegment = Regex("^(v\\d+(beta\\d*)?|openai|anthropic|api|chat|completions|messages|models)$", RegexOption.IGNORE_CASE)
    private val keyShape = Regex("sk-[A-Za-z0-9_\\-]{8,}")

    /** `scheme://host[:port]` of [url], or `(no endpoint)` when it has no scheme and host. */
    fun publicEndpoint(url: String): String {
        val uri = parse(url) ?: return "(no endpoint)"
        val scheme = uri.scheme ?: return "(no endpoint)"
        val host = uri.host ?: return "(no endpoint)"
        val shown = if (host.contains(':') && !host.startsWith("[")) "[$host]" else host
        return "$scheme://$shown" + if (uri.port > 0) ":${uri.port}" else ""
    }

    /** [text] with every URL in [urls], its path segments, query and password replaced. */
    fun scrubUrl(text: String, vararg urls: String): String {
        var result = text
        for (raw in urls) {
            val url = raw.trim()
            if (url.isEmpty()) continue
            val uri = parse(url)
            val pieces = mutableSetOf(url, url.trimEnd('/'))
            if (uri != null) {
                uri.rawPath.orEmpty().split('/').filterTo(pieces) { it.length >= 4 && !plainSegment.matches(it) }
                val query = uri.rawQuery.orEmpty()
                if (query.length >= 4) pieces += query
                query.split('&').mapNotNull { it.substringAfter('=', "").takeIf { v -> v.length >= 4 } }.forEach {
                    pieces += it
                    pieces += runCatching { URLDecoder.decode(it, Charsets.UTF_8) }.getOrDefault(it)
                }
                uri.rawUserInfo?.substringAfter(':', "")?.takeIf { it.length >= 4 }?.let { pieces += it }
            }
            val public = publicEndpoint(url)
            for (piece in pieces.filter { it.isNotEmpty() }.sortedByDescending { it.length }) {
                result = result.replace(piece, if (piece.trimEnd('/') == url.trimEnd('/')) public else "[redacted]")
            }
        }
        return result
    }

    /** [text] without the endpoint's URL or the [key], and without anything shaped like an `sk-` key. */
    fun clean(text: String, baseUrl: String, key: String?): String {
        var result = text
        if (!key.isNullOrBlank()) result = result.replace(key, "***")
        result = scrubUrl(result, baseUrl)
        return keyShape.replace(result, "sk-[redacted]")
    }

    private fun parse(url: String): URI? = runCatching { URI(url.trim()) }.getOrNull()
}
