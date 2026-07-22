package com.jetbrains.acadus.engine

import com.intellij.openapi.vfs.LocalFileSystem
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.putJsonObject
import java.io.File

/**
 * W2: Idempotent project scaffolder. Creates only what is missing, never overwrites.
 * Both the New Project wizard (W1) and the Convert action (W2) call this.
 */
object ProjectScaffolder {

    data class ScaffoldOptions(
        val manuscriptFormat: Format = Format.MARKDOWN,
        val createExampleProducer: Boolean = false,
        val initGitIfAbsent: Boolean = false,
        val appendRequirements: Boolean = true,
        val gitignoreArtifacts: Boolean = false   // produced artifacts committed by default
    )

    enum class Format { MARKDOWN, LATEX }

    data class ScaffoldResult(
        val created: List<String>,
        val skipped: List<String>
    )

    fun scaffold(baseDir: File, manuscriptRoot: String, options: ScaffoldOptions): ScaffoldResult {
        val created = mutableListOf<String>()
        val skipped = mutableListOf<String>()

        fun createDir(rel: String) {
            val d = File(baseDir, rel)
            if (d.exists()) { skipped.add("$rel/"); return }
            d.mkdirs()
            File(d, ".gitkeep").createNewFile()
            created.add("$rel/")
        }

        fun createFile(rel: String, content: String) {
            val f = File(baseDir, rel)
            if (f.exists()) { skipped.add(rel); return }
            f.parentFile.mkdirs()
            f.writeText(content)
            created.add(rel)
        }

        fun appendFile(rel: String, content: String) {
            val f = File(baseDir, rel)
            if (f.exists()) {
                if (!f.readText().contains(content.trim())) { f.appendText("\n$content"); created.add("$rel (appended)") }
                else skipped.add(rel)
            } else {
                f.parentFile.mkdirs(); f.writeText(content); created.add(rel)
            }
        }

        // Registers the bundled ARS (academic-research-skills) plugin so citation checking works
        // out of the box, without clobbering any marketplaces/plugins the user already configured.
        fun mergeArsClaudeSettings() {
            val rel = ".claude/settings.json"
            val marketplaceKey = "academic-research-skills"
            val pluginKey = "academic-research-skills@academic-research-skills"

            val f = File(baseDir, rel)
            val existing = if (f.exists()) {
                runCatching { Json.parseToJsonElement(f.readText()).jsonObject }.getOrNull()
            } else null

            val marketplaces = (existing?.get("extraKnownMarketplaces") as? JsonObject) ?: JsonObject(emptyMap())
            if (marketplaces.containsKey(marketplaceKey)) { skipped.add(rel); return }

            val marketplaceEntry = buildJsonObject {
                putJsonObject("source") {
                    put("source", JsonPrimitive("github"))
                    put("repo", JsonPrimitive("Imbad0202/academic-research-skills"))
                }
            }
            val plugins = (existing?.get("enabledPlugins") as? JsonObject) ?: JsonObject(emptyMap())

            val merged = JsonObject(
                (existing ?: JsonObject(emptyMap())) +
                    mapOf(
                        "extraKnownMarketplaces" to JsonObject(marketplaces + (marketplaceKey to marketplaceEntry)),
                        "enabledPlugins" to JsonObject(plugins + (pluginKey to JsonPrimitive(true)))
                    )
            )

            f.parentFile.mkdirs()
            val tmp = File(f.parentFile, "${f.name}.tmp")
            tmp.writeText(Json { prettyPrint = true }.encodeToString(JsonObject.serializer(), merged))
            tmp.renameTo(f)

            created.add(if (existing == null) rel else "$rel (merged ARS plugin config)")
        }

        createDir("data")
        createDir("scripts")
        createDir("results")
        createDir("figures")
        createDir(manuscriptRoot.trimEnd('/'))

        // .acadus/manifest.yaml skeleton
        createFile(".acadus/manifest.yaml", """
version: 1
producers:
  # Example producer — remove or replace with your own scripts.
  # - id: train
  #   script: scripts/train.py
  #   inputs: [data/raw.csv]
  #   # args: [--epochs, 20]
  #   # env: {SEED: "42"}
  #   artifacts:
  #     - id: fig_loss
  #       kind: figure
  #       path: figures/loss.png
  #     - id: acc
  #       kind: value
  #       path: results/metrics.json
  #       selector: ${'$'}.accuracy
  #       format: ".2%"
""".trimIndent())

        // .acadus/acadus.conf — non-secret config template
        createFile(".acadus/acadus.conf", """
# Acadus project config — commit this file; never put api-key here.
acadus {
  ai {
    # provider = "http"   # uncomment to override the default
    http {
      # base-url = "https://openrouter.ai/api/v1"
      # model = "openai/gpt-4o-mini"
    }
  }
}
""".trimIndent())

        // .claude/settings.json — registers the bundled ARS plugin (CC-BY-NC-4.0, internal use only)
        mergeArsClaudeSettings()

        // Manuscript file
        when (options.manuscriptFormat) {
            Format.MARKDOWN -> createFile("$manuscriptRoot/manuscript.md", "# My Research Paper\n\n")
            Format.LATEX -> {
                createFile("$manuscriptRoot/main.tex", "\\documentclass{article}\n\\usepackage{acadus-values}\n\\begin{document}\n\\title{My Paper}\n\\maketitle\n\\end{document}\n")
            }
        }

        // Example producer script (optional)
        if (options.createExampleProducer) {
            createFile("scripts/example_producer.py", """
import json
import os

os.makedirs("results", exist_ok=True)
os.makedirs("figures", exist_ok=True)

# Replace with your real computation.
result = {"accuracy": 0.924}

with open("results/metrics.json", "w") as f:
    json.dump(result, f)

print("Done.")
""".trimIndent())
        }

        // .gitignore — runs and caches always ignored; produced artifacts committed.
        appendFile(".gitignore", """
# Acadus plugin caches
.acadus/runs/
.acadus/graph.json
.acadus/latex-state.json
""".trimIndent())

        if (options.gitignoreArtifacts) {
            appendFile(".gitignore", "results/\nfigures/\n")
        }

        // requirements.txt
        if (options.appendRequirements) {
            appendFile("requirements.txt", "acadus-provenance\n")
        }

        // Init git if absent
        if (options.initGitIfAbsent && !File(baseDir, ".git").exists()) {
            try {
                ProcessBuilder("git", "init").directory(baseDir).start().waitFor()
                created.add(".git/ (initialized)")
            } catch (_: Exception) { skipped.add(".git/ (init failed)") }
        }

        // Refresh VFS
        LocalFileSystem.getInstance().refreshIoFiles(
            listOf(File(baseDir, ".acadus"), File(baseDir, ".claude"), File(baseDir, "scripts"),
                File(baseDir, "data"), File(baseDir, manuscriptRoot))
        )

        return ScaffoldResult(created, skipped)
    }
}
