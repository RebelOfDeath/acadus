package io.acadus.ui.tikz

import com.intellij.ide.util.PropertiesComponent

/** The editor's three switches, kept for the whole IDE. */
object TikzSettingsStore {
    private const val PREFIX = "acadus.tikz."

    fun load(): TikzMessages.Settings {
        val store = PropertiesComponent.getInstance()
        return TikzMessages.Settings(
            store.getBoolean(PREFIX + "snap", true),
            store.getBoolean(PREFIX + "grid", true),
            store.getBoolean(PREFIX + "autoPreview", true),
        )
    }

    fun save(settings: TikzMessages.Settings) {
        val store = PropertiesComponent.getInstance()
        store.setValue(PREFIX + "snap", settings.snap, true)
        store.setValue(PREFIX + "grid", settings.grid, true)
        store.setValue(PREFIX + "autoPreview", settings.autoPreview, true)
    }
}
