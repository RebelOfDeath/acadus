package com.jetbrains.acadus

import com.intellij.openapi.components.service
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.engine.ClaimGroundingService
import com.jetbrains.acadus.engine.ProvenanceGraphService

class ClaimGroundingTest : BasePlatformTestCase() {

    override fun setUp() {
        super.setUp()
        project.basePath?.let { path ->
            java.io.File(path, ".acadus/graph.json").delete()
        }
    }

    private fun setupProject(generatedValueText: String) {
        myFixture.addFileToProject(".acadus/manifest.yaml", """
            version: 1
            producers:
              - id: train
                script: scripts/train.py
                inputs: [data/raw.csv, scripts/train.py]
                artifacts:
                  - id: acc
                    kind: value
                    path: results/metrics.json
                    selector: $.accuracy
                    format: ".2%"
        """.trimIndent())
        myFixture.addFileToProject("scripts/train.py", "print('train')")
        myFixture.addFileToProject("data/raw.csv", "x,y\n1,2")
        myFixture.addFileToProject("results/metrics.json", """{"accuracy": 0.924}""")
        myFixture.addFileToProject("paper/main.tex", """
            \documentclass{article}
            \usepackage{acadus}
            \begin{document}
            The accuracy is \acadusvalue{acc} on the test set.
            \end{document}
        """.trimIndent())
        // renderedText for a LaTeX value binding is only populated from the generated
        // values file, so it stands in for the "rendered in the manuscript" text here.
        myFixture.addFileToProject(
            "acadus-values.tex",
            "\\expandafter\\def\\csname acadus@acc\\endcsname{${escapeGeneratedValue(generatedValueText)}}\n"
        )
    }

    private fun escapeGeneratedValue(value: String): String = value.replace("%", "\\%")

    fun testValueMatchesSourceNoProblems() {
        setupProject("92.40%")

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val grounding = project.service<ClaimGroundingService>()
        val problems = grounding.verifyValues()

        assertEquals("No problems when value matches source", 0, problems.size)
    }

    fun testValueMismatchDetected() {
        setupProject("99.99%")

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val grounding = project.service<ClaimGroundingService>()
        val problems = grounding.verifyValues()

        assertEquals(1, problems.size)
        val problem = problems[0]
        assertEquals("acc", problem.binding.artifactId)
        assertEquals("92.40%", problem.expected)
        assertEquals("99.99%", problem.actual)
    }

    fun testHandEditedValueDetected() {
        setupProject("92.40%")

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        // Simulate user hand-editing the generated values file (the only place a LaTeX
        // value binding's rendered text lives).
        val valuesFile = myFixture.findFileInTempDir("acadus-values.tex")!!
        com.intellij.openapi.application.WriteAction.runAndWait<Exception> {
            val content = String(valuesFile.contentsToByteArray())
            val newContent = content.replace("92.40", "95.00")
            valuesFile.setBinaryContent(newContent.toByteArray())
        }

        // Rebuild to pick up the changed binding text
        graphService.rebuild()

        val grounding = project.service<ClaimGroundingService>()
        val problems = grounding.verifyValues()

        assertEquals(1, problems.size)
        assertEquals("92.40%", problems[0].expected)
        assertEquals("95.00%", problems[0].actual)
    }

    fun testMultipleValuesVerified() {
        myFixture.addFileToProject(".acadus/manifest.yaml", """
            version: 1
            producers:
              - id: train
                script: scripts/train.py
                inputs: [data/raw.csv]
                artifacts:
                  - id: acc
                    kind: value
                    path: results/metrics.json
                    selector: $.accuracy
                    format: ".2%"
                  - id: loss_val
                    kind: value
                    path: results/metrics.json
                    selector: $.loss
                    format: ".3f"
        """.trimIndent())
        myFixture.addFileToProject("scripts/train.py", "print('train')")
        myFixture.addFileToProject("data/raw.csv", "x,y")
        myFixture.addFileToProject("results/metrics.json", """{"accuracy": 0.924, "loss": 0.150}""")
        myFixture.addFileToProject("paper/main.tex", """
            \documentclass{article}
            \usepackage{acadus}
            \begin{document}
            Accuracy: \acadusvalue{acc}, loss: \acadusvalue{loss_val}.
            \end{document}
        """.trimIndent())
        myFixture.addFileToProject("acadus-values.tex", """
            \expandafter\def\csname acadus@acc\endcsname{92.40\%}
            \expandafter\def\csname acadus@loss_val\endcsname{0.150}
        """.trimIndent())

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val grounding = project.service<ClaimGroundingService>()
        val problems = grounding.verifyValues()

        assertEquals("Both values match", 0, problems.size)
    }
}
