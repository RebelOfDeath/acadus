package io.acadus.ui.slides

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.ComboBox
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.openapi.ui.ValidationInfo
import com.intellij.openapi.util.text.StringUtil
import com.intellij.ui.SimpleListCellRenderer
import com.intellij.ui.components.JBCheckBox
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBTextField
import com.intellij.util.ui.FormBuilder
import io.acadus.AcadusBundle
import io.acadus.engine.slides.SlideTemplate
import java.awt.Image
import java.io.ByteArrayInputStream
import java.util.Base64
import javax.imageio.ImageIO
import javax.swing.ImageIcon
import javax.swing.JComponent

/** Asks for the name of a template and whether it belongs to the project. */
class SaveTemplateDialog(project: Project, suggested: String) : DialogWrapper(project) {
    private val nameField = JBTextField(suggested, 30)
    private val projectBox = JBCheckBox(AcadusBundle.message("slides.template.inProject"))

    val name: String get() = nameField.text.trim()
    val inProject: Boolean get() = projectBox.isSelected

    init {
        title = AcadusBundle.message("slides.template.save")
        init()
    }

    override fun createCenterPanel(): JComponent = FormBuilder.createFormBuilder()
        .addLabeledComponent(AcadusBundle.message("slides.template.name"), nameField)
        .addComponent(projectBox)
        .panel

    override fun getPreferredFocusedComponent() = nameField

    override fun doValidate(): ValidationInfo? =
        if (name.isEmpty()) ValidationInfo(AcadusBundle.message("slides.template.name"), nameField) else null
}

/**
 * Asks for the template, the file name and the title of a new deck. [folder] is where it goes, relative to the project and
 * empty for the project itself.
 */
class NewPresentationDialog(project: Project, templates: List<SlideTemplate>, folder: String) : DialogWrapper(project) {
    private val templateBox = ComboBox(templates.toTypedArray())
    private val fileField = JBTextField("slides", 30)
    private val titleField = JBTextField(30)
    private val preview = JBLabel()
    private val description = JBLabel()
    private val place = JBLabel(
        if (folder.isEmpty()) AcadusBundle.message("slides.new.projectFolder") else AcadusBundle.message("slides.new.folder", folder),
    )

    val template: SlideTemplate get() = templateBox.item
    val stem: String? get() = NewPresentation.stem(fileField.text)
    val heading: String get() = titleField.text.trim()

    init {
        title = AcadusBundle.message("slides.new.title")
        templateBox.renderer = SimpleListCellRenderer.create("") { it.name }
        // The first one that this TeX can compile.
        templates.firstOrNull { it.missing.isEmpty() }?.let { templateBox.item = it }
        templateBox.addActionListener { show(template) }
        show(template)
        init()
    }

    private fun show(template: SlideTemplate) {
        preview.icon = template.preview?.let { url ->
            ImageIO.read(ByteArrayInputStream(Base64.getDecoder().decode(url.substringAfter(','))))
                ?.let { ImageIcon(it.getScaledInstance(PREVIEW_WIDTH, -1, Image.SCALE_SMOOTH)) }
        }
        val text =
            if (template.missing.isEmpty()) template.description
            else AcadusBundle.message("slides.new.missing", template.missingPackages.joinToString(", "))
        // As wide as the picture, so that a long description does not stretch the dialog.
        description.text = "<html><body style='width: ${PREVIEW_WIDTH}px'>${StringUtil.escapeXmlEntities(text)}</body></html>"
    }

    override fun createCenterPanel(): JComponent = FormBuilder.createFormBuilder()
        .addLabeledComponent(AcadusBundle.message("slides.new.template"), templateBox)
        .addComponentToRightColumn(preview)
        .addComponentToRightColumn(description)
        .addLabeledComponent(AcadusBundle.message("slides.new.name"), fileField)
        .addComponentToRightColumn(place)
        .addLabeledComponent(AcadusBundle.message("slides.new.heading"), titleField)
        .panel

    override fun getPreferredFocusedComponent() = fileField

    override fun doValidate(): ValidationInfo? =
        if (stem == null) ValidationInfo(AcadusBundle.message("slides.new.badName"), fileField) else null

    private companion object {
        const val PREVIEW_WIDTH = 320
    }
}
