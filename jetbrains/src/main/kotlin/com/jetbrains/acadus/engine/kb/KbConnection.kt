package com.jetbrains.acadus.engine.kb

import com.intellij.util.execution.ParametersListUtil
import com.jetbrains.acadus.adapters.kb.KbServers

/** How a project reaches its knowledge base. */
enum class KbConnectionKind(val id: String, val label: String) {
    /** A folder on this machine, with acadus-kb run here. Everything before multi-tenancy. */
    FOLDER("folder", "Local folder"),

    /** acadus-kb run through a command prefix such as `docker exec -i NAME` or `ssh HOST`. */
    COMMAND("command", "Command (Docker, SSH)"),

    /** A hosted knowledge base on an acadus-kb org server. */
    SERVER("server", "Server");

    companion object {
        fun of(id: String): KbConnectionKind = entries.firstOrNull { it.id == id.trim().lowercase() } ?: FOLDER
    }
}

/**
 * The connection settings of one project. [commandPrefix] is the program and arguments that run
 * a command somewhere else (the acadus-kb arguments are appended to it) and [remoteRoot] is the
 * knowledge base's folder as that command sees it; [serverUrl] and [serverSlug] name a hosted
 * knowledge base. The fields of the other kinds are ignored.
 */
data class KbConnection(
    val kind: KbConnectionKind = KbConnectionKind.FOLDER,
    val commandPrefix: List<String> = emptyList(),
    val remoteRoot: String = "",
    val serverUrl: String = "",
    val serverSlug: String = ""
) {
    /** `<server>/kb/<slug>` for a server connection that is complete, else null. */
    val hostedUrl: String?
        get() = if (kind == KbConnectionKind.SERVER && serverUrl.isNotBlank() && serverSlug.isNotBlank()) KbServers.kbUrl(serverUrl, serverSlug) else null

    /** Whether the fields the [kind] needs are filled in. */
    val configured: Boolean
        get() = when (kind) {
            KbConnectionKind.FOLDER -> true
            KbConnectionKind.COMMAND -> commandPrefix.isNotEmpty()
            KbConnectionKind.SERVER -> hostedUrl != null
        }

    /** A short description for the status line and the agent tools. */
    fun describe(): String = when (kind) {
        KbConnectionKind.FOLDER -> "folder"
        KbConnectionKind.COMMAND -> "command: ${commandPrefix.joinToString(" ")}" + (if (remoteRoot.isNotBlank()) " (knowledge base at $remoteRoot)" else "")
        KbConnectionKind.SERVER -> hostedUrl ?: "server (not set up)"
    }

    companion object {
        /** Splits a prefix as typed, with quotes for arguments that hold spaces. No shell runs it. */
        fun parsePrefix(text: String): List<String> = ParametersListUtil.parse(text.trim()).filter { it.isNotEmpty() }
    }
}
