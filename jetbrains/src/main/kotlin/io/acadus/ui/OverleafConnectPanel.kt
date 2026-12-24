package io.acadus.ui

import com.intellij.openapi.ui.DialogPanel
import com.intellij.ui.dsl.builder.bindSelected
import com.intellij.ui.dsl.builder.bindText
import com.intellij.ui.dsl.builder.panel
import io.acadus.AcadusBundle
import io.acadus.adapters.OverleafUrlNormalizer
import io.acadus.settings.OverleafCredentials
import javax.swing.JPasswordField

/** Used by [OverleafConnectDialog] to connect a project's manuscript to its Overleaf git remote. */
class OverleafConnectPanel {

    var remoteUrl: String = ""

    /** Keep the token as the account default, which later connections start with. */
    var useTokenForAll: Boolean = false
    private val tokenField = JPasswordField(30)

    val component: DialogPanel = panel {
        row("Overleaf project:") {
            textField().bindText(::remoteUrl)
                .comment(
                    "Paste the git URL from the Overleaf project menu (Git), just the project id, " +
                        "or https://git@git.overleaf.com/&lt;project id&gt;. All three work."
                )
        }
        row("Git token:") {
            cell(tokenField)
                .comment("Overleaf's account-level git token. Stored in the system keychain, never written to a project file.")
        }
        row("") {
            checkBox(AcadusBundle.message("overleaf.connect.token.forAll")).bindSelected(::useTokenForAll)
        }
    }

    init {
        OverleafCredentials.resolveDefaultToken()?.let { tokenField.text = it }
    }

    /** Normalized to the canonical https://git.overleaf.com/<project_id> form. */
    fun normalizedRemoteUrl(): String = OverleafUrlNormalizer.normalize(remoteUrl)

    fun token(): String =
        String(tokenField.password).trim().ifBlank { OverleafUrlNormalizer.embeddedToken(remoteUrl).orEmpty() }

    fun apply() = component.apply()
}
