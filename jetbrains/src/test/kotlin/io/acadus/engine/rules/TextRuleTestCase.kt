package io.acadus.engine.rules

import com.intellij.openapi.project.guessProjectDir
import com.intellij.testFramework.VfsTestUtil
import io.acadus.adapters.exp.ExperimentProjectTestCase
import java.io.File

/** A project with two values that differ and print the same (`a` 0.812, `b` 0.8149) and one larger one (`c`). */
abstract class TextRuleTestCase : ExperimentProjectTestCase() {

    protected val rulesFile get() = File(baseDir, RuleStore.PATH)

    protected fun declareValues() {
        val artifacts = listOf("a", "b", "c", "gone").joinToString("") {
            "      - {id: $it, kind: value, path: out/m.json, selector: \"\$.$it\", format: \"%.2f\"}\n"
        }
        write(".acadus/manifest.yaml", "version: 1\nproducers:\n  - id: train\n    script: scripts/train.py\n    artifacts:\n$artifacts")
        result("{\"a\": 0.812, \"b\": 0.8149, \"c\": 0.9}")
        mirror()
    }

    protected fun result(json: String) {
        VfsTestUtil.createFile(project.guessProjectDir()!!, "out/m.json", json)
    }

    protected fun paper(vararg lines: String) = myFixture.addFileToProject("paper/main.tex", lines.joinToString("\n", postfix = "\n"))
}
