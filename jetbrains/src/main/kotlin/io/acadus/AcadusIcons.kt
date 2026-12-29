package io.acadus

import com.intellij.openapi.util.IconLoader
import javax.swing.Icon

object AcadusIcons {
    @JvmField
    val ToolWindow: Icon = IconLoader.getIcon("/icons/acadusToolWindow.svg", AcadusIcons::class.java)

    @JvmField
    val GutterFresh: Icon = IconLoader.getIcon("/icons/gutterFresh.svg", AcadusIcons::class.java)

    @JvmField
    val GutterStale: Icon = IconLoader.getIcon("/icons/gutterStale.svg", AcadusIcons::class.java)

    @JvmField
    val Slides: Icon = IconLoader.getIcon("/icons/slides.svg", AcadusIcons::class.java)
}
