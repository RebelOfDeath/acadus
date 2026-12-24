package io.acadus.engine.setup

import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.settings.AcadusProjectSettings
import io.acadus.settings.AcadusWebHelpProvider
import io.acadus.ui.OverviewPanel

class SetupCatalogueTest : BasePlatformTestCase() {

    private val catalogue = SetupCatalogue.instance
    private fun feature(id: String) = catalogue.features.first { it.id == id }

    fun testTheFirstQuestionHasTheSixJobs() {
        assertEquals("What do you want to do?", catalogue.question)
        assertEquals(
            listOf("numbers", "references", "figures", "papers", "experiments", "overleaf"),
            catalogue.features.filter { it.isJob }.map { it.id }
        )
    }

    /** The surfaces share one list, so an action that does not exist here would be a dead link. */
    fun testEveryActionTopicAndIconExists() {
        val actions = catalogue.features.flatMap { listOfNotNull(it.jetbrains.start, it.jetbrains.open) } +
            catalogue.needs.values.mapNotNull { it.fix?.jetbrains }
        for (action in actions) assertNotNull(action.action, ActionManager.getInstance().getAction(action.action))
        for (feature in catalogue.features) {
            assertTrue(feature.id, feature.id in OverviewPanel.FEATURE_ICONS)
            assertFalse(feature.topic, AcadusWebHelpProvider.urlFor("io.acadus.${feature.topic}").endsWith("/index.html"))
            for (fact in feature.needs) assertTrue(fact.name, fact in catalogue.needs)
        }
    }

    fun testAFeatureIsInUseOrNeedsTheFirstMissingThingOrIsReady() {
        val references = feature("references")
        fun text(vararg facts: SetupFact) = SetupCatalogue.stateText(catalogue.state(references, facts.toSet()))
        assertEquals("Needs a .bib file", text())
        assertEquals("Needs acadus-kb", text(SetupFact.BIBLIOGRAPHY))
        assertEquals("Ready", text(SetupFact.BIBLIOGRAPHY, SetupFact.ACADUS_KB))
        // A knowledge base that is there counts, also while the program is missing.
        assertEquals(FeatureState.InUse, catalogue.state(feature("papers"), setOf(SetupFact.KNOWLEDGE_BASE)))
    }

    fun testTheActionStartsOpensOrGetsWhatIsMissing() {
        fun action(id: String, vararg facts: SetupFact) =
            feature(id).let { SetupCatalogue.action(FeatureStatus(it, catalogue.state(it, facts.toSet())))?.action }
        assertEquals("Acadus.KnowledgeBase.Open", action("papers", SetupFact.KNOWLEDGE_BASE))
        assertEquals("Acadus.InitializeProject", action("rules"))
        // The feature offers to install its own tool.
        assertEquals("Acadus.SetUpExperiments", action("experiments"))
        assertNull("only the person can add a .bib file", action("references"))
    }

    fun testTheServiceLooksAtTheProject() {
        myFixture.addFileToProject("thesis/thesis.tex", "\\documentclass{book}\n")
        myFixture.addFileToProject("thesis/refs.bib", "@book{a}\n")
        val settings = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        val remote = settings.overleafRemoteUrl
        try {
            settings.overleafRemoteUrl = "https://git.overleaf.com/x"
            val facts = SetupService.getInstance(project).facts()
            assertTrue(facts.toString(), facts.containsAll(listOf(SetupFact.MANUSCRIPT, SetupFact.BIBLIOGRAPHY, SetupFact.OVERLEAF)))
            assertFalse(facts.toString(), SetupFact.PROJECT in facts)
            assertFalse(facts.toString(), SetupFact.TRACKED_MANUSCRIPT in facts)
            assertEquals(FoundManuscript("thesis", "thesis/thesis.tex"), SetupService.getInstance(project).findManuscript())

            myFixture.addFileToProject("thesis/results.tex", "It is \\acadusvalue{acc}.\n")
            assertTrue(SetupFact.TRACKED_MANUSCRIPT in SetupService.getInstance(project).facts())
        } finally {
            settings.overleafRemoteUrl = remote
        }
    }
}
