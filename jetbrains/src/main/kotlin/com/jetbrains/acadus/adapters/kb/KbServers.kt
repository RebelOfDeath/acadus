package com.jetbrains.acadus.adapters.kb

import java.net.URI

/**
 * Where an acadus-kb org server is and which requests may carry a personal access token to it.
 * Pure string handling, so the rules that keep a token from reaching the wrong place can be
 * tested without a browser or a network.
 */
object KbServers {

    private val LOOPBACK = setOf("localhost", "127.0.0.1", "::1", "[::1]")

    /** A server URL as stored and compared: trimmed, no trailing slash. Null when it is not an http(s) URL with a host. */
    fun normalize(url: String): String? {
        val text = url.trim().trimEnd('/')
        val uri = runCatching { URI(text) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase() ?: return null
        if ((scheme != "http" && scheme != "https") || uri.host.isNullOrBlank()) return null
        if (uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null) return null
        return text
    }

    /** Why [url] cannot be a server address, or null when it can. */
    fun problem(url: String): String? {
        if (url.isBlank()) return "Enter the server's address, for example https://kb.example.org."
        val normalized = normalize(url)
            ?: return "The server address must be an http or https URL without credentials, a query, or a fragment."
        if (!mayCarryToken(normalized)) return "A token must not travel over plain http; use an https address (http is accepted for localhost only)."
        return null
    }

    /** The hosted knowledge base [slug] on [server]: where its web UI, API, MCP, and snapshot live. */
    fun kbUrl(server: String, slug: String): String = "${server.trimEnd('/')}/kb/$slug"

    /** The server and slug of a hosted knowledge base URL (`<server>/kb/<slug>`), or null for anything else. */
    fun split(kbUrl: String): Pair<String, String>? {
        val text = kbUrl.trim().trimEnd('/')
        val at = text.lastIndexOf("/kb/")
        if (at < 0) return null
        val slug = text.substring(at + 4)
        if (!Regex("[a-z0-9][a-z0-9-]*").matches(slug)) return null
        val server = normalize(text.substring(0, at)) ?: return null
        return server to slug
    }

    /** `scheme://host[:port]` of [url], with the scheme and host in lower case; null when it has none. */
    fun origin(url: String?): String? {
        val uri = runCatching { URI(url ?: return null) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase() ?: return null
        val host = uri.host?.lowercase() ?: return null
        return if (uri.port == -1) "$scheme://$host" else "$scheme://$host:${uri.port}"
    }

    /**
     * Whether [url] is on the same origin as [server]: same scheme, host, and effective port, and
     * no credentials in the URL. A prefix test would accept `https://kb.example.org.evil.test`
     * and `https://kb.example.org@evil.test`; this does not.
     */
    fun sameOrigin(server: String, url: String?): Boolean {
        val a = runCatching { URI(server) }.getOrNull() ?: return false
        val b = runCatching { URI(url ?: return false) }.getOrNull() ?: return false
        if (b.rawUserInfo != null) return false
        val schemeA = a.scheme?.lowercase() ?: return false
        val schemeB = b.scheme?.lowercase() ?: return false
        val hostA = a.host?.lowercase() ?: return false
        val hostB = b.host?.lowercase() ?: return false
        return schemeA == schemeB && hostA == hostB && effectivePort(a, schemeA) == effectivePort(b, schemeB)
    }

    private fun effectivePort(uri: URI, scheme: String): Int = if (uri.port != -1) uri.port else if (scheme == "https") 443 else 80

    /** A token goes over https, or over plain http to the local machine only, as acadus-kb itself requires. */
    fun mayCarryToken(server: String): Boolean {
        val uri = runCatching { URI(server) }.getOrNull() ?: return false
        val host = uri.host?.lowercase() ?: return false
        return uri.scheme?.lowercase() == "https" || (uri.scheme?.lowercase() == "http" && host in LOOPBACK)
    }

    /**
     * Whether a browser request to [url] should carry the token for [server]: the same origin,
     * and only where a token may travel at all.
     */
    fun shouldSendToken(server: String, url: String?): Boolean = mayCarryToken(server) && sameOrigin(server, url)

    /**
     * The environment variable that carries a server's token to acadus-kb: `ACADUS_PAT_` plus
     * the host (and a non-default port), upper-cased, so `https://kb.example.org` is
     * `ACADUS_PAT_KB_EXAMPLE_ORG`. It is the `token_env` written into `[[upstreams]]`, so a
     * terminal user can export the same variable.
     */
    fun tokenEnv(server: String): String {
        val uri = URI(server)
        val port = if (uri.port == -1 || (uri.scheme == "https" && uri.port == 443) || (uri.scheme == "http" && uri.port == 80)) "" else "_${uri.port}"
        val host = uri.host.uppercase().replace(Regex("[^A-Z0-9]"), "_")
        return "ACADUS_PAT_$host$port"
    }
}
