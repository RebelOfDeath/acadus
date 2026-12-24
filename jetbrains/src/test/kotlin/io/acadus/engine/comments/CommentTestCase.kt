package io.acadus.engine.comments

import com.intellij.openapi.components.service
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import java.io.File
import java.util.concurrent.TimeUnit

/** A project on disk with one manuscript file, in a Git repository of its own with a user name. */
abstract class CommentTestCase : BasePlatformTestCase() {

    protected val baseDir get() = File(project.basePath!!)
    protected val tex get() = File(baseDir, "paper/main.tex")
    protected val comments get() = project.service<CommentService>()

    override fun setUp() {
        super.setUp()
        baseDir.mkdirs()
        // The light project's folder is shared between tests.
        listOf(".acadus", ".git", "paper").forEach { File(baseDir, it).deleteRecursively() }
        File(baseDir, ".acadus").mkdirs()
        tex.parentFile.mkdirs()
        tex.writeText(TEX)
        git("init", "-q")
        git("config", "user.name", "Ada Lovelace")
        git("config", "user.email", "ada@example.org")
    }

    override fun tearDown() {
        try {
            listOf(".acadus", ".git", "paper").forEach { File(baseDir, it).deleteRecursively() }
        } finally {
            super.tearDown()
        }
    }

    protected fun git(vararg args: String) {
        val process = ProcessBuilder(listOf("git") + args).directory(baseDir)
            .redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD).start()
        check(process.waitFor(30, TimeUnit.SECONDS) && process.exitValue() == 0) { "git ${args.toList()} failed" }
    }

    protected fun start(text: String = "By how much?"): LocatedThread {
        val at = TEX.indexOf("beats")
        return comments.start("paper/main.tex", at, at + "beats".length, text)
    }

    /** Every file of the comments folder. */
    protected fun commentFiles(): List<File> = File(baseDir, CommentFormat.DIR).walkTopDown().filter { it.isFile }.toList()

    companion object {
        const val TEX = "We train the model.\nOur model beats the baseline.\nIt is fast.\n"
    }
}
