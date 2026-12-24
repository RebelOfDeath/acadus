package io.acadus.engine.setup

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * What can be true of a project or a machine. A feature needs some of these, and counts as in use when some of
 * them hold. TypeScript: `SetupFact` in `setup/catalogue.ts`.
 */
@Serializable
enum class SetupFact {
    /** `.acadus/manifest.yaml` exists. */
    @SerialName("project") PROJECT,

    /** The manuscript is set up for tracked values: `acadus.sty` is there, or a `.tex` file uses it. */
    @SerialName("tracked-manuscript") TRACKED_MANUSCRIPT,

    /** A `.tex` file exists. */
    @SerialName("manuscript") MANUSCRIPT,

    /** A `.bib` file exists. */
    @SerialName("bibliography") BIBLIOGRAPHY,

    /** The LaTeX engine of the settings is installed. */
    @SerialName("latex") LATEX,

    /** The acadus-kb program is installed. */
    @SerialName("acadus-kb") ACADUS_KB,

    /** The project has a knowledge base. */
    @SerialName("knowledge-base") KNOWLEDGE_BASE,

    /** The acadus-exp program is installed. */
    @SerialName("acadus-exp") ACADUS_EXP,

    /** An experiment is declared in `.acadus/experiments/`. */
    @SerialName("experiments") EXPERIMENTS,

    /** An Overleaf project is connected. */
    @SerialName("overleaf") OVERLEAF,

    /** The AI backend for rewrites is set and its program or address is known. */
    @SerialName("rewriter") REWRITER,

    /** Accepted text rules exist. */
    @SerialName("rules") RULES
}

/** An action of this plugin with the text of its link. */
@Serializable
data class SetupAction(val label: String, val action: String)

@Serializable
data class SetupActions(val start: SetupAction, val open: SetupAction? = null)

@Serializable
data class SetupFix(val jetbrains: SetupAction? = null)

/** What a feature may be missing. [text] completes "Needs ...". */
@Serializable
data class SetupNeed(
    val text: String,
    /** The feature's own start action notices that this is missing and helps with it. */
    val startFixes: Boolean = false,
    val fix: SetupFix? = null
)

@Serializable
data class SetupFeature(
    val id: String,
    /** `job`: an answer to the first question. `more`: listed under "Also available" only. */
    val group: String,
    val title: String,
    val summary: String,
    val needs: List<SetupFact>,
    /** In use when there is at least one and all hold. */
    val inUse: List<SetupFact>,
    /** The documentation topic without the `io.acadus.` prefix. */
    val topic: String,
    val jetbrains: SetupActions
) {
    val isJob: Boolean get() = group == "job"
}

sealed interface FeatureState {
    data object Ready : FeatureState
    data object InUse : FeatureState
    data class Needs(val fact: SetupFact, val need: SetupNeed) : FeatureState
}

data class FeatureStatus(val feature: SetupFeature, val state: FeatureState)

/**
 * The list of features that every surface of Acadus shows. This plugin's `setup/features.json` is the original;
 * `scripts/sync-setup-catalogue.py` copies it to the others. TypeScript: `SetupCatalogue`.
 */
@Serializable
data class SetupCatalogue(
    val question: String,
    val hint: String,
    val alsoAvailable: String,
    val needs: Map<SetupFact, SetupNeed>,
    val features: List<SetupFeature>
) {

    /** The state of [feature] when [facts] hold: in use, else what it lacks first, else ready. */
    fun state(feature: SetupFeature, facts: Set<SetupFact>): FeatureState {
        if (feature.inUse.isNotEmpty() && facts.containsAll(feature.inUse)) return FeatureState.InUse
        val missing = feature.needs.firstOrNull { it !in facts } ?: return FeatureState.Ready
        return FeatureState.Needs(missing, needs.getValue(missing))
    }

    fun status(facts: Set<SetupFact>): List<FeatureStatus> = features.map { FeatureStatus(it, state(it, facts)) }

    companion object {
        const val RESOURCE = "/setup/features.json"
        private val json = Json { ignoreUnknownKeys = true }

        val instance: SetupCatalogue by lazy {
            val text = SetupCatalogue::class.java.getResourceAsStream(RESOURCE)!!.use { it.readBytes().toString(Charsets.UTF_8) }
            json.decodeFromString<SetupCatalogue>(text)
        }

        /** `Ready`, `In use` or `Needs acadus-kb`. */
        fun stateText(state: FeatureState): String = when (state) {
            FeatureState.Ready -> "Ready"
            FeatureState.InUse -> "In use"
            is FeatureState.Needs -> "Needs ${state.need.text}"
        }

        /**
         * The one action a feature offers in this state: open it when it is in use, get what is missing when an
         * action can, else start it. Null when only the person can help, for example with a `.bib` file.
         */
        fun action(status: FeatureStatus): SetupAction? {
            val actions = status.feature.jetbrains
            return when (val state = status.state) {
                FeatureState.InUse -> actions.open ?: actions.start
                FeatureState.Ready -> actions.start
                is FeatureState.Needs -> if (state.need.startFixes) actions.start else state.need.fix?.jetbrains
            }
        }
    }
}
