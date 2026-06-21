package com.jetbrains.acadus.engine

import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.VirtualFile
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import com.jetbrains.acadus.model.Producer
import java.security.MessageDigest

class FingerprintService(private val project: Project) {

    private val hashCache = mutableMapOf<Pair<String, Long>, String>()

    fun inputsHash(producer: Producer): String {
        val baseDir = project.guessProjectDir() ?: return ""
        val digest = MessageDigest.getInstance("SHA-256")

        val inputPaths = buildList {
            addAll(producer.inputs)
            if (producer.script !in producer.inputs) {
                add(producer.script)
            }
        }.sorted()

        for (path in inputPaths) {
            val file = baseDir.findFileByRelativePath(path)
            if (file != null && !file.isDirectory) {
                val hash = contentHash(file)
                digest.update(path.toByteArray())
                digest.update(hash.toByteArray())
            }
        }

        digest.update(envSignature().toByteArray())

        return "sha256:" + digest.digest().toHexString()
    }

    fun outputHash(artifact: ArtifactDecl): String {
        val baseDir = project.guessProjectDir() ?: return ""
        val file = baseDir.findFileByRelativePath(artifact.path) ?: return ""

        if (artifact.kind == ArtifactKind.VALUE && artifact.selector != null) {
            val content = String(file.contentsToByteArray(), Charsets.UTF_8)
            val extracted = JsonSelector.extract(content, artifact.selector) ?: return ""
            val formatted = JsonSelector.formatValue(extracted, artifact.format)
            return "sha256:" + sha256(formatted.toByteArray())
        }

        return contentHash(file)
    }

    fun extractFormattedValue(artifact: ArtifactDecl): String? {
        val baseDir = project.guessProjectDir() ?: return null
        val file = baseDir.findFileByRelativePath(artifact.path) ?: return null

        if (artifact.kind != ArtifactKind.VALUE || artifact.selector == null) return null

        val content = String(file.contentsToByteArray(), Charsets.UTF_8)
        val extracted = JsonSelector.extract(content, artifact.selector) ?: return null
        return JsonSelector.formatValue(extracted, artifact.format)
    }

    fun envSignature(): String {
        val pythonSig = "project-interpreter"
        return try {
            val latexService = com.jetbrains.acadus.engine.latex.LaTeXCompilationService(project)
            val latexSig = latexService.resolveToolchainSignature()
            "$pythonSig;$latexSig"
        } catch (_: Exception) {
            pythonSig
        }
    }

    fun contentHash(file: VirtualFile): String {
        val key = Pair(file.path, file.modificationStamp)
        return hashCache.getOrPut(key) {
            val bytes = file.contentsToByteArray()
            "sha256:" + sha256(bytes)
        }
    }

    fun invalidateCache() {
        hashCache.clear()
    }

    private fun sha256(data: ByteArray): String {
        return MessageDigest.getInstance("SHA-256").digest(data).toHexString()
    }

    private fun ByteArray.toHexString(): String =
        joinToString("") { "%02x".format(it) }
}
