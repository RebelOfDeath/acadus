package io.acadus.ui.tikz

import com.intellij.ide.ui.LafManager
import com.intellij.openapi.editor.colors.EditorColorsManager
import com.intellij.ui.ColorUtil
import com.intellij.ui.JBColor
import com.intellij.util.ui.JBUI
import com.intellij.util.ui.UIUtil
import java.awt.Color
import javax.swing.UIManager

/** The IDE theme as the CSS variables the page uses, which are those of a VS Code webview. */
object TikzTheme {

    data class Theme(val dark: Boolean, val highContrast: Boolean, val variables: Map<String, String>) {
        val bodyClass: String
            get() = listOfNotNull(
                if (dark) "vscode-dark" else "vscode-light",
                if (highContrast) "vscode-high-contrast" else null,
                if (highContrast && !dark) "vscode-high-contrast-light" else null,
            ).joinToString(" ")

        fun stylesheet(): String =
            ":root { color-scheme: ${if (dark) "dark" else "light"}; " +
                variables.entries.joinToString(" ") { "${it.key}: ${it.value};" } + " }"

        /** JavaScript that applies this theme to the open page. */
        fun script(): String {
            val set = variables.entries.joinToString("") { "s.setProperty(${quote(it.key)}, ${quote(it.value)});" }
            return "(() => { const s = document.documentElement.style; s.colorScheme = ${quote(if (dark) "dark" else "light")}; " +
                "s.cssText = ''; s.colorScheme = ${quote(if (dark) "dark" else "light")}; $set " +
                "if (document.body) document.body.className = ${quote(bodyClass)}; })();"
        }

        private fun quote(s: String): String = "'" + s.replace("\\", "\\\\").replace("'", "\\'").replace("\n", " ") + "'"
    }

    fun css(color: Color): String =
        if (color.alpha == 255) "#" + ColorUtil.toHex(color)
        else "rgba(${color.red}, ${color.green}, ${color.blue}, ${Math.round(color.alpha / 255.0 * 100) / 100.0})"

    private fun named(key: String, fallback: () -> Color): Color = UIManager.getColor(key) ?: fallback()

    private fun family(name: String, fallback: String): String =
        "'" + name.replace(Regex("[^A-Za-z0-9 ._-]"), "") + "', " + fallback

    /** Reads the colors of the current look and feel. Call on the EDT. */
    fun current(): Theme {
        val scheme = EditorColorsManager.getInstance().globalScheme
        val dark = !JBColor.isBright()
        val lafName = LafManager.getInstance().currentUIThemeLookAndFeel?.name.orEmpty()
        val highContrast = lafName.contains("contrast", ignoreCase = true)

        val foreground = UIUtil.getLabelForeground()
        val muted = UIUtil.getContextHelpForeground()
        val panel = UIUtil.getPanelBackground()
        val editor = scheme.defaultBackground
        val border = JBColor.border()
        val focus = named("Component.focusColor") { JBColor(0x3574F0, 0x3574F0) }
        val field = UIUtil.getTextFieldBackground()
        val fieldText = UIUtil.getTextFieldForeground()
        val fieldBorder = named("Component.borderColor") { border }
        val button = named("Button.default.startBackground") { JBColor(0x3574F0, 0x3574F0) }
        val buttonText = named("Button.default.foreground") { JBColor(0xFFFFFF, 0xFFFFFF) }
        val secondary = named("Button.startBackground") { panel }
        val secondaryText = named("Button.foreground") { foreground }
        val selection = UIUtil.getListSelectionBackground(true)
        val selectionText = UIUtil.getListSelectionForeground(true)
        val hover = JBUI.CurrentTheme.ActionButton.hoverBackground()
        val pressed = JBUI.CurrentTheme.ActionButton.pressedBackground()
        val popup = named("PopupMenu.background") { panel }
        val link = JBUI.CurrentTheme.Link.Foreground.ENABLED
        val error = named("Label.errorForeground") { JBColor(0xC75450, 0xDB5C5C) }
        val warning: Color = JBColor(0xA66F00, 0xD9A343)
        val info: Color = JBColor(0x3574F0, 0x548AF7)
        val success: Color = JBColor(0x208A3C, 0x57965C)

        fun tinted(color: Color) = ColorUtil.toAlpha(color, 40)

        val colors = linkedMapOf<String, Color>(
            "--vscode-foreground" to foreground,
            "--vscode-descriptionForeground" to muted,
            "--vscode-icon-foreground" to foreground,
            "--vscode-errorForeground" to error,
            "--vscode-focusBorder" to focus,
            "--vscode-editor-background" to editor,
            "--vscode-sideBar-background" to panel,
            "--vscode-sideBarSectionHeader-background" to panel,
            "--vscode-sideBarSectionHeader-foreground" to foreground,
            "--vscode-sideBarSectionHeader-border" to border,
            "--vscode-panel-border" to border,
            "--vscode-widget-border" to border,
            "--vscode-widget-shadow" to Color(0, 0, 0, if (dark) 90 else 40),
            "--vscode-editorWidget-background" to popup,
            "--vscode-editorWidget-foreground" to foreground,
            "--vscode-editorWidget-border" to border,
            "--vscode-editorWarning-foreground" to warning,
            "--vscode-editorInfo-foreground" to info,
            "--vscode-input-background" to field,
            "--vscode-input-foreground" to fieldText,
            "--vscode-input-border" to fieldBorder,
            "--vscode-inputOption-activeBackground" to pressed,
            "--vscode-inputOption-activeBorder" to focus,
            "--vscode-inputOption-activeForeground" to foreground,
            "--vscode-inputValidation-errorBackground" to tinted(error),
            "--vscode-inputValidation-errorBorder" to error,
            "--vscode-inputValidation-warningBackground" to tinted(warning),
            "--vscode-inputValidation-warningBorder" to warning,
            "--vscode-inputValidation-infoBackground" to tinted(info),
            "--vscode-inputValidation-infoBorder" to info,
            "--vscode-dropdown-background" to field,
            "--vscode-dropdown-foreground" to fieldText,
            "--vscode-dropdown-border" to fieldBorder,
            "--vscode-button-background" to button,
            "--vscode-button-foreground" to buttonText,
            "--vscode-button-secondaryBackground" to secondary,
            "--vscode-button-secondaryForeground" to secondaryText,
            "--vscode-list-activeSelectionBackground" to selection,
            "--vscode-list-activeSelectionForeground" to selectionText,
            "--vscode-list-inactiveSelectionBackground" to UIUtil.getListSelectionBackground(false),
            "--vscode-list-inactiveSelectionForeground" to UIUtil.getListSelectionForeground(false),
            "--vscode-list-hoverBackground" to hover,
            "--vscode-toolbar-hoverBackground" to hover,
            "--vscode-toolbar-activeBackground" to pressed,
            "--vscode-menu-background" to popup,
            "--vscode-menu-foreground" to foreground,
            "--vscode-menu-border" to border,
            "--vscode-menu-selectionBackground" to selection,
            "--vscode-menu-selectionForeground" to selectionText,
            "--vscode-notifications-background" to popup,
            "--vscode-notifications-foreground" to foreground,
            "--vscode-notifications-border" to border,
            "--vscode-badge-background" to button,
            "--vscode-badge-foreground" to buttonText,
            "--vscode-progressBar-background" to info,
            "--vscode-sash-hoverBorder" to focus,
            "--vscode-scrollbarSlider-background" to ColorUtil.toAlpha(muted, 80),
            "--vscode-textLink-foreground" to link,
            "--vscode-textLink-activeForeground" to link,
            "--vscode-testing-iconPassed" to success,
            "--vscode-testing-iconFailed" to error,
        )
        if (highContrast) colors["--vscode-contrastBorder"] = border

        val variables = LinkedHashMap<String, String>()
        colors.forEach { (name, color) -> variables[name] = css(color) }
        val label = UIUtil.getLabelFont()
        variables["--vscode-font-family"] = family(label.family, "system-ui, sans-serif")
        variables["--vscode-font-size"] = "13px"
        variables["--vscode-font-weight"] = "normal"
        variables["--vscode-editor-font-family"] = family(scheme.editorFontName, "'JetBrains Mono', monospace")
        return Theme(dark, highContrast, variables)
    }
}
