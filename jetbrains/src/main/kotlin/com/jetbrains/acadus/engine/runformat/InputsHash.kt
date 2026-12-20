package com.jetbrains.acadus.engine.runformat

import com.jetbrains.acadus.model.EnvironmentIdentity
import com.jetbrains.acadus.model.Producer
import kotlinx.serialization.json.JsonObject
import java.nio.file.FileSystems
import java.security.MessageDigest

/**
 * The inputs hash of `docs/run-format.md`, "The inputs hash". The input files, the args, and
 * the env map are sections 1 to 3 and are the same in both fingerprint versions; version 2 ends
 * with the environment identity, the params, and the seed ([v2]), version 1 with an
 * interpreter signature string ([v1]).
 */
object InputsHash {

    val ENV_KINDS = listOf("bare", "venv", "uv", "conda", "modules", "docker", "podman", "apptainer")

    fun isGlob(path: String) = path.any { it == '*' || it == '?' || it == '[' }

    /**
     * The paths of the first section, sorted by UTF-16 code units and without duplicates: the explicit
     * inputs, the script unless it is already an input, each argument that does not start with `-`
     * and names a file or folder, and every file that matches an input glob. Folders and missing
     * paths stay in the list; hashing skips them.
     */
    fun inputPaths(tree: ProjectTree, producer: Producer): List<String> {
        val (explicit, globs) = producer.inputs.partition { !isGlob(it) }
        val paths = buildSet {
            addAll(explicit)
            if (producer.script.isNotEmpty() && producer.script !in producer.inputs) add(producer.script)
            for (arg in producer.args) if (!arg.startsWith("-") && tree.exists(arg)) add(arg)
        }.toMutableSet()
        if (globs.isNotEmpty()) {
            val matchers = globs.map { FileSystems.getDefault().getPathMatcher("glob:$it") }
            for (rel in tree.walk()) {
                val path = java.nio.file.Paths.get(rel)
                if (matchers.any { it.matches(path) }) paths.add(rel)
            }
        }
        return paths.sorted()
    }

    /** Version 2: sections 1 to 3, then `NUL "environment:" kind ";" identity`, the params, and the seed. */
    fun v2(tree: ProjectTree, producer: Producer, environment: EnvironmentIdentity, params: JsonObject? = null, seed: Long? = null): String {
        if (environment.kind !in ENV_KINDS) throw FingerprintException("environment kind '${environment.kind}' is not one of ${ENV_KINDS.joinToString(", ")}")
        if (environment.identity.isEmpty()) throw FingerprintException("an environment identity needs a non-empty identity")
        val digest = common(tree, producer)
        digest.update("\u0000environment:${environment.kind};${environment.identity}".toByteArray(Charsets.UTF_8))
        if (params != null && params.isNotEmpty()) digest.update(("\u0000params:" + CanonicalJson.encode(params)).toByteArray(Charsets.UTF_8))
        if (seed != null) digest.update("\u0000seed:$seed".toByteArray(Charsets.UTF_8))
        return finish(digest)
    }

    /** Version 1: sections 1 to 3, then [envSignature] (`interpreter:<path>;version:<text>`). Kept to check fingerprints written before version 2. */
    fun v1(tree: ProjectTree, producer: Producer, envSignature: String): String {
        val digest = common(tree, producer)
        digest.update(envSignature.toByteArray(Charsets.UTF_8))
        return finish(digest)
    }

    private fun common(tree: ProjectTree, producer: Producer): MessageDigest {
        val digest = MessageDigest.getInstance("SHA-256")
        for (path in inputPaths(tree, producer)) {
            val hash = tree.fileHash(path) ?: continue
            digest.update(path.toByteArray(Charsets.UTF_8))
            digest.update(hash.toByteArray(Charsets.US_ASCII))
        }
        if (producer.args.isNotEmpty()) digest.update(producer.args.joinToString("\u0000").toByteArray(Charsets.UTF_8))
        if (producer.env.isNotEmpty()) {
            digest.update(producer.env.entries.sortedBy { it.key }.joinToString("\u0000") { "${it.key}=${it.value}" }.toByteArray(Charsets.UTF_8))
        }
        return digest
    }

    private fun finish(digest: MessageDigest): String = "sha256:" + digest.digest().joinToString("") { "%02x".format(it) }
}
