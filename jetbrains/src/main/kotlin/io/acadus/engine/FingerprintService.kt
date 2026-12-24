package io.acadus.engine

import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import io.acadus.engine.runformat.DiskTree
import io.acadus.engine.runformat.InputsHash
import io.acadus.engine.runformat.OutputHash
import io.acadus.engine.runformat.ProjectTree
import io.acadus.engine.runformat.VfsTree
import io.acadus.engine.runformat.WalkOnce
import io.acadus.engine.runformat.sha256Hash
import io.acadus.model.ArtifactDecl
import io.acadus.model.ArtifactKind
import io.acadus.model.EnvironmentIdentity
import io.acadus.model.Fingerprint
import io.acadus.model.Producer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File

/**
 * Fingerprints under the rules of `docs/agents/exp/run-format.md` (acadus-exp). [inputsHash] is fingerprint
 * version 2: the environment identity in place of the interpreter's path, the fixed glob ignore
 * list, `/` separators. A fingerprint recorded before version 2 (`graph.json` without
 * `fingerprintVersion`) is still checked under its own rules, see [inputsHashMatches].
 */
class FingerprintService(private val project: Project) {

    companion object {
        /** The version [inputsHash] computes and new fingerprints record. */
        const val VERSION = 2

        /** The version of fingerprints written before the field existed; [legacyInputsHash] and [inputsHashV1] compute it. */
        const val LEGACY_VERSION = 1

        /** Lockfiles whose bytes stand for the project's dependencies in the environment identity, the first one found. */
        val LOCKFILES = listOf("uv.lock", "poetry.lock", "pdm.lock", "Pipfile.lock", "requirements.lock", "conda-lock.yml")

        private const val MAX_CACHED_HASHES = 20_000

        private class StampedValue(val stamp: Long, val value: ArtifactValue?)

        /** A value as its file holds it and as the manuscript shows it. */
        private class ArtifactValue(val raw: String, val formatted: String)

        /** Formatted values by file, selector, and format, shared by every instance (highlighting makes one per pass). */
        private val formattedValues = java.util.concurrent.ConcurrentHashMap<String, StampedValue>()
    }

    private val hashCache = mutableMapOf<Pair<String, Long>, String>()
    private val diskHashes = HashMap<Triple<String, Long, Long>, String>()
    private val valueHashes = HashMap<String, Pair<Long, String>>()

    /** The trees of the pass running on this thread, see [inPass]; null outside a pass. */
    private val passTrees = ThreadLocal<MutableMap<Int, ProjectTree>?>()

    /**
     * Runs [block] as one pass over the project: every inputs hash computed inside it shares one
     * tree per fingerprint version, so a glob walk happens once per pass, not once per artifact
     * and signature. The files and rules are the same as outside a pass. Nested calls join the
     * outer pass.
     */
    fun <T> inPass(block: () -> T): T {
        if (passTrees.get() != null) return block()
        passTrees.set(HashMap())
        try {
            return block()
        } finally {
            passTrees.remove()
            trimCaches()
        }
    }

    /** Keeps the hash caches bounded; their keys carry the modification time, so dropping entries only costs a rehash. */
    private fun trimCaches() {
        synchronized(hashCache) { if (hashCache.size > MAX_CACHED_HASHES) hashCache.clear() }
        synchronized(diskHashes) { if (diskHashes.size > MAX_CACHED_HASHES) diskHashes.clear() }
        synchronized(valueHashes) { if (valueHashes.size > MAX_CACHED_HASHES) valueHashes.clear() }
    }

    /** The version 2 inputs hash of [producer], with the environment its interpreter gives. [params] and [seed] are for runs that have them. */
    fun inputsHash(producer: Producer, params: JsonObject? = null, seed: Long? = null): String =
        inputsHash(producer, environmentIdentityFor(producer), params, seed)

    /** The version 2 inputs hash under an explicit [environment]; "" when the project has no root. */
    fun inputsHash(producer: Producer, environment: EnvironmentIdentity, params: JsonObject? = null, seed: Long? = null): String {
        val tree = tree(VERSION) ?: return ""
        return InputsHash.v2(tree, producer, environment, params, seed)
    }

    /** The version 1 inputs hash, with the interpreter signature of [producer]; see [ProvenanceGraphService.envSignatureFor]. */
    fun inputsHashV1(producer: Producer): String =
        inputsHashV1(producer, project.service<ProvenanceGraphService>().envSignatureFor(producer))

    /** The version 1 inputs hash as fingerprints recorded it before per-producer signatures; see [ProvenanceGraphService.legacyEnvSignature]. */
    fun legacyInputsHash(producer: Producer): String =
        inputsHashV1(producer, project.service<ProvenanceGraphService>().legacyEnvSignature)

    private fun inputsHashV1(producer: Producer, envSignature: String): String {
        val tree = tree(LEGACY_VERSION) ?: return ""
        return InputsHash.v1(tree, producer, envSignature)
    }

    /** Whether [version] is a fingerprint version this build can compute. */
    fun supports(version: Int): Boolean = version == VERSION || version == LEGACY_VERSION

    /**
     * Whether [producer]'s inputs still hash to [recorded], under the rules of the [version] that
     * recorded it. A version 1 hash is recomputed under version 1 (either interpreter signature
     * it has used) and never compared with a version 2 hash; false for a version this build does
     * not know, so that the caller can say why.
     */
    fun inputsHashMatches(producer: Producer, recorded: String, version: Int): Boolean = when (version) {
        VERSION -> inputsHash(producer) == recorded
        LEGACY_VERSION -> inputsHashV1(producer) == recorded || legacyInputsHash(producer) == recorded
        else -> false
    }

    /** [inputsHashMatches] for a graph fingerprint. */
    fun inputsHashMatches(producer: Producer, fingerprint: Fingerprint): Boolean =
        inputsHashMatches(producer, fingerprint.inputsHash, fingerprint.fingerprintVersion)

    /** The inputs hash of the rules a fingerprint of [version] used, for display next to the recorded one; "" for an unknown version. */
    fun currentInputsHash(producer: Producer, version: Int): String = when (version) {
        VERSION -> inputsHash(producer)
        LEGACY_VERSION -> inputsHashV1(producer)
        else -> ""
    }

    /**
     * What the producer's environment is, without a machine path: `bare` with `python=<version>`
     * of the interpreter it runs under and `lock=<hash>` of the project's lockfile when it has
     * one (`lock=sha256:...;python=3.12.4`). A version that cannot be found is `python=unknown`,
     * and the details say so.
     *
     * A producer of the `r`, `julia`, `matlab`, `octave` or `stata` kind has `<kind>=<version>` and
     * `lock=<hash>` of the language's lock file instead, and a `command` producer with a `toolchain` has
     * `tool<N>=<first output line>` for each toolchain command next to the Python pairs, as acadus-exp
     * records them for a bare environment. The version commands run once per session.
     */
    fun environmentIdentityFor(producer: Producer): EnvironmentIdentity {
        LanguageIdentity.languageFor(producer.runKind)?.let { return languageIdentity(producer, it) }
        val interpreter = try {
            project.service<io.acadus.adapters.ExecutionService>().configuredInterpreter(producer)
        } catch (_: Exception) {
            null
        }
        return environmentIdentityFor(producer, interpreter)
    }

    /** [environmentIdentityFor] when the Python interpreter of [producer] is already known (null when none is). */
    internal fun environmentIdentityFor(producer: Producer, interpreter: String?): EnvironmentIdentity {
        LanguageIdentity.languageFor(producer.runKind)?.let { return languageIdentity(producer, it) }
        val toolchain = if (producer.runKind == "command") LanguageIdentity.toolchainOf(producer.run) else null
        if (toolchain == null) return environmentIdentity(interpreter)
        val pairs = pythonPairs(interpreter)
        LanguageIdentity.addToolchain(pairs, toolchain, workingDirectory(producer))
        return identityOf(pairs)
    }

    /** [environmentIdentityFor] for the interpreter at [interpreterPath] (null when none is known). */
    fun environmentIdentity(interpreterPath: String?): EnvironmentIdentity = identityOf(pythonPairs(interpreterPath))

    private fun identityOf(pairs: LanguageIdentity.Pairs): EnvironmentIdentity {
        val details = if (pairs.notes.isEmpty()) null
        else JsonObject(mapOf("note" to JsonPrimitive(pairs.notes.joinToString(" "))))
        return EnvironmentIdentity("bare", LanguageIdentity.identityString(pairs.pairs), details)
    }

    /** `lock` and `python` of the interpreter, and the note when its version is unknown. */
    private fun pythonPairs(interpreterPath: String?): LanguageIdentity.Pairs {
        val python = project.service<ProvenanceGraphService>().pythonVersion(interpreterPath)
        val lock = lockHash(LOCKFILES)
        val pairs = mutableMapOf("python" to (python ?: "unknown"))
        if (lock != null) pairs["lock"] = lock
        val notes = mutableListOf<String>()
        if (python == null) notes += "The interpreter's version could not be determined."
        return LanguageIdentity.Pairs(pairs, notes)
    }

    private fun languageIdentity(producer: Producer, language: LanguageIdentity.Spec): EnvironmentIdentity =
        identityOf(LanguageIdentity.languagePairs(language, producer.run, workingDirectory(producer), lockHash(language.lockFiles)))

    /** The folder the producer's commands run in: the project root, or its `cwd` under it. */
    private fun workingDirectory(producer: Producer): File? {
        val base = project.basePath ?: return null
        return if (producer.cwd.isNullOrBlank()) File(base) else File(base, producer.cwd)
    }

    /** The hash of the first of [names] that exists at the project root, or null. */
    private fun lockHash(names: List<String>): String? {
        val tree = tree(VERSION) ?: return null
        return names.firstNotNullOfOrNull { tree.fileHash(it) }
    }

    /**
     * The project as [version] reads it: the disk for version 2 when the root is a local folder,
     * the virtual file system otherwise (and for the walk version 1 made).
     */
    private fun tree(version: Int): ProjectTree? {
        val pass = passTrees.get()
        pass?.get(version)?.let { return it }
        val baseDir = project.guessProjectDir() ?: return null
        val tree = if (version >= VERSION && baseDir.fileSystem === LocalFileSystem.getInstance()) DiskTree(File(baseDir.path), diskHashes)
        else VfsTree(baseDir, legacyWalk = version < VERSION, hashOf = ::contentHash)
        if (pass == null) return tree
        return WalkOnce(tree).also { pass[version] = it }
    }

    fun outputHash(artifact: ArtifactDecl): String {
        val baseDir = project.guessProjectDir() ?: return ""
        val file = baseDir.findFileByRelativePath(artifact.path) ?: return ""

        if (artifact.kind == ArtifactKind.VALUE && artifact.selector != null) {
            // Formatting every value of a large results file is slow, so the hash is kept per file version.
            val key = "${file.path}\u0000${artifact.selector}\u0000${artifact.format}"
            val stamp = file.modificationStamp
            synchronized(valueHashes) { valueHashes[key] }?.takeIf { it.first == stamp }?.let { return it.second }
            val bytes = ReadAction.compute<ByteArray, Throwable> { file.contentsToByteArray() }
            // No hash when the selector finds nothing or the format is outside the set the run format fixes.
            return OutputHash.of(artifact, bytes).orEmpty().also { synchronized(valueHashes) { valueHashes[key] = stamp to it } }
        }

        if (file.isDirectory) return ""
        return contentHash(file)
    }

    fun extractFormattedValue(artifact: ArtifactDecl): String? = valueOf(artifact)?.formatted

    /** The value as its file holds it, before the artifact's display format; text rules compare these. */
    fun extractRawValue(artifact: ArtifactDecl): String? = valueOf(artifact)?.raw

    private fun valueOf(artifact: ArtifactDecl): ArtifactValue? {
        val baseDir = project.guessProjectDir() ?: return null
        val file = baseDir.findFileByRelativePath(artifact.path) ?: return null

        if (artifact.kind != ArtifactKind.VALUE || artifact.selector == null) return null

        // Highlighting asks for every \acadusvalue on every pass, so the value is kept per file version.
        val key = "${file.path}\u0000${artifact.selector}\u0000${artifact.format}"
        val stamp = file.modificationStamp
        formattedValues[key]?.takeIf { it.stamp == stamp }?.let { return it.value }
        val content = ReadAction.compute<String, Throwable> {
            String(file.contentsToByteArray(), Charsets.UTF_8)
        }
        val value = extractValue(content, artifact.selector)?.let { ArtifactValue(it, JsonSelector.formatValue(it, artifact.format)) }
        if (formattedValues.size > MAX_CACHED_HASHES) formattedValues.clear()
        formattedValues[key] = StampedValue(stamp, value)
        return value
    }

    /** P5: dispatch on selector prefix: `$.` reads JSON, `csv:` reads CSV. */
    private fun extractValue(content: String, selector: String): String? = when {
        selector.startsWith("csv:") -> CsvSelector.extract(content, selector)
        else -> JsonSelector.extract(content, selector)
    }

    fun contentHash(file: VirtualFile): String {
        val key = Pair(file.path, file.modificationStamp)
        return synchronized(hashCache) { hashCache[key] } ?: run {
            // D8: VirtualFile content reads must happen inside a read action.
            val bytes = ReadAction.compute<ByteArray, Throwable> { file.contentsToByteArray() }
            sha256Hash(bytes).also { synchronized(hashCache) { hashCache[key] = it } }
        }
    }

    fun invalidateCache() {
        synchronized(hashCache) { hashCache.clear() }
        synchronized(diskHashes) { diskHashes.clear() }
        synchronized(valueHashes) { valueHashes.clear() }
    }
}
