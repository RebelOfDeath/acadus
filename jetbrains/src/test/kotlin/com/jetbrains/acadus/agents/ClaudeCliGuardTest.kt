package com.jetbrains.acadus.agents

import junit.framework.TestCase
import java.io.File

/**
 * Model and agent calls go through [AgentService]. Only the claude-cli engine's package may build a
 * Claude Code command line, so this fails when any other source file mentions the helper that does.
 */
class ClaudeCliGuardTest : TestCase() {

    private val needle = "ClaudeCli" + "." + "buildCommand"
    private val enginePackage = "com/jetbrains/acadus/agents/claudecli/"

    fun testNoCodeOutsideTheEnginePackageBuildsClaudeCommands() {
        val roots = listOf("src/main", "src/test").map(::File).filter { it.isDirectory }
        assertTrue("run from the project directory", roots.isNotEmpty())

        val offenders = roots.flatMap { root ->
            root.walkTopDown()
                .filter { it.isFile && (it.extension == "kt" || it.extension == "java") }
                .filter { !it.invariantSeparatorsPath.contains(enginePackage) }
                .filter { needle in it.readText() }
                .map { it.path }
                .toList()
        }
        assertTrue("Only the claude-cli engine may call it; submit an AgentJob instead: $offenders", offenders.isEmpty())
    }

    fun testTheScanSeesTheEnginePackage() {
        val engineFile = File("src/main/kotlin/" + enginePackage + "ClaudeCliEngine.kt")
        assertTrue(engineFile.isFile)
        assertTrue("the engine does use the helper, so the scan has something to exclude", needle in engineFile.readText())
    }
}
