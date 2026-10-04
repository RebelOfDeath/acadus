package com.jetbrains.acadus.engine

import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.openapi.vfs.VirtualFile
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import com.jetbrains.acadus.model.Producer
import java.nio.file.FileSystems
import java.security.MessageDigest

class FingerprintService(private val project: Project) {

    private val hashCache = mutableMapOf<Pair<String, Long>, String>()

    fun inputsHash(producer: Producer): String =
        inputsHash(producer, project.service<ProvenanceGraphService>().envSignatureFor(producer))

    /** [inputsHash] as fingerprints recorded it before per-producer signatures; see [ProvenanceGraphService.legacyEnvSignature]. */
    fun legacyInputsHash(producer: Producer): String =
        inputsHash(producer, project.service<ProvenanceGraphService>().legacyEnvSignature)

    private fun inputsHash(producer: Producer, envSignature: String): String {
        val baseDir = project.guessProjectDir() ?: return ""
        val digest = MessageDigest.getInstance("SHA-256")

        // Expand explicit paths and globs together, then sort for determinism.
        val (explicitPaths, globPatterns) = producer.inputs.partition { !isGlob(it) }

        val allInputPaths = buildSet {
            addAll(explicitPaths)
            if (producer.script !in producer.inputs) add(producer.script)
            // Also treat any arg that resolves to an existing project-relative file as an input.
            for (arg in producer.args) {
                if (!arg.startsWith("-") && baseDir.findFileByRelativePath(arg) != null) add(arg)
            }
        }.sorted().toMutableList()

        // Glob expansion — walk the VFS once and match all patterns.
        if (globPatterns.isNotEmpty()) {
            val matchers = globPatterns.map { pattern ->
                FileSystems.getDefault().getPathMatcher("glob:$pattern")
            }
            val basePath = java.nio.file.Paths.get(baseDir.path)
            VfsUtilCore.iterateChildrenRecursively(baseDir, null) { vf ->
                if (!vf.isDirectory) {
                    val rel = basePath.relativize(java.nio.file.Paths.get(vf.path))
                    if (matchers.any { it.matches(rel) }) {
                        allInputPaths.add(rel.toString())
                    }
                }
                true
            }
            allInputPaths.sort()
        }

        for (path in allInputPaths.distinct()) {
            // A file written outside the IDE (a new script, one an agent just created) can be
            // missing from the VFS until its next refresh. Skipping it recorded a hash without
            // the file, so the producer turned stale as soon as the VFS caught up. Hashing it
            // from disk gives the same bytes either way.
            val file = baseDir.findFileByRelativePath(path)
            val hash = when {
                file != null -> if (file.isDirectory) null else contentHash(file)
                else -> java.io.File(baseDir.path, path).takeIf { it.isFile }?.let { "sha256:" + sha256(it.readBytes()) }
            } ?: continue
            digest.update(path.toByteArray())
            digest.update(hash.toByteArray())
        }

        // P2: include args and env in hash so changing them marks artifacts stale.
        if (producer.args.isNotEmpty()) {
            digest.update(producer.args.joinToString("\u0000").toByteArray())
        }
        if (producer.env.isNotEmpty()) {
            digest.update(producer.env.entries.sortedBy { it.key }
                .joinToString("\u0000") { "${it.key}=${it.value}" }.toByteArray())
        }

        digest.update(envSignature.toByteArray())

        return "sha256:" + digest.digest().toHexString()
    }

    fun outputHash(artifact: ArtifactDecl): String {
        val baseDir = project.guessProjectDir() ?: return ""
        val file = baseDir.findFileByRelativePath(artifact.path) ?: return ""

        if (artifact.kind == ArtifactKind.VALUE && artifact.selector != null) {
            val content = ReadAction.compute<String, Throwable> {
                String(file.contentsToByteArray(), Charsets.UTF_8)
            }
            val extracted = extractValue(content, artifact.selector) ?: return ""
            val formatted = JsonSelector.formatValue(extracted, artifact.format)
            return "sha256:" + sha256(formatted.toByteArray())
        }

        return contentHash(file)
    }

    fun extractFormattedValue(artifact: ArtifactDecl): String? {
        val baseDir = project.guessProjectDir() ?: return null
        val file = baseDir.findFileByRelativePath(artifact.path) ?: return null

        if (artifact.kind != ArtifactKind.VALUE || artifact.selector == null) return null

        val content = ReadAction.compute<String, Throwable> {
            String(file.contentsToByteArray(), Charsets.UTF_8)
        }
        val extracted = extractValue(content, artifact.selector) ?: return null
        return JsonSelector.formatValue(extracted, artifact.format)
    }

    /** P5: dispatch on selector prefix — $.  → JSON, csv: → CSV. */
    private fun extractValue(content: String, selector: String): String? = when {
        selector.startsWith("csv:") -> CsvSelector.extract(content, selector)
        else -> JsonSelector.extract(content, selector)
    }

    fun contentHash(file: VirtualFile): String {
        val key = Pair(file.path, file.modificationStamp)
        return hashCache.getOrPut(key) {
            // D8: VirtualFile content reads must happen inside a read action.
            val bytes = ReadAction.compute<ByteArray, Throwable> { file.contentsToByteArray() }
            "sha256:" + sha256(bytes)
        }
    }

    fun invalidateCache() { hashCache.clear() }

    private fun isGlob(path: String) = path.any { it == '*' || it == '?' || it == '[' }

    private fun sha256(data: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(data).toHexString()

    private fun ByteArray.toHexString(): String =
        joinToString("") { "%02x".format(it) }
}
