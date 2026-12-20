"""Captures the documentation screenshots into the repository's docs/images/jetbrains/ from the example project.

    ./gradlew screenshotIde                 # in one shell; open examples/iris-classification
    python3 src/screenshotUiTest/driver/shoot_docs.py

The IDE runs Material Theme UI's GitHub Dark with Atom Material Icons, the look the docs show.
A trailing newline is appended to scripts/train.py for the staleness shots and removed again."""
from __future__ import annotations

import sys
import time
from pathlib import Path

from ide import IDE, close_dialogs

REPO = Path(__file__).resolve().parents[4]
OUT = REPO / "docs" / "images" / "jetbrains"
EXAMPLE = REPO / "examples" / "iris-classification"


def select_tab(ide: IDE, index: int) -> None:
    ide.later(f"""var cm = com.intellij.openapi.wm.ToolWindowManager.getInstance({ide.PROJECT}).getToolWindow("Acadus").getContentManager()
                  cm.setSelectedContent(cm.getContent({index}))""")
    time.sleep(2.5)


def open_kb(ide: IDE, route: str = "") -> None:
    tab = ide.acadus_class("io.acadus.ui.kb.KnowledgeBaseTab")
    ide.later(f"""var t = {tab}
        t.getField("INSTANCE").get(null).getClass().getMethod("open", com.intellij.openapi.project.Project, java.lang.String)
         .invoke(t.getField("INSTANCE").get(null), {ide.PROJECT}, "{route}")""")


def tool_window_width(ide: IDE, width: int) -> None:
    """Sets the Acadus tool window to [width] pixels. stretchWidth is relative, so a fixed
    stretch would add up over runs, since the IDE remembers the width."""
    ide.later(f"""var twm = com.intellij.openapi.wm.ToolWindowManager.getInstance({ide.PROJECT})
                  var tw = twm.getToolWindow('Acadus')
                  if (twm.isMaximized(tw)) twm.setMaximized(tw, false)
                  tw.stretchWidth({width} - tw.getComponent().getWidth())""")
    time.sleep(2)


def prepare(ide: IDE) -> None:
    ide.frame_size(1440, 900)
    ide.expire_notifications()
    ide.hide_all_tool_windows()
    ide.close_all_editors()
    time.sleep(2)
    ide.hide_trial_button()


def main() -> None:
    ide = IDE()
    ide.wait_until("return com.intellij.openapi.project.ProjectManager.getInstance().getOpenProjects().length == 1", timeout=180)
    ide.wait_smart()
    OUT.mkdir(parents=True, exist_ok=True)

    # Compile inside the IDE first, so its record of the PDF matches the manuscript.
    sync = ide.acadus_class("io.acadus.engine.latex.LaTeXPdfSyncService")
    ide.later(f"{ide.PROJECT}.getService({sync}).compileNow()")
    time.sleep(20)

    # The editor with its PDF preview, and the tool window's Overview.
    prepare(ide)
    ide.open_file("paper/main.tex", line=76)
    ide.tool_window("Acadus")
    time.sleep(4)
    # Wide enough that all five tabs show next to the header buttons.
    tool_window_width(ide, 640)
    select_tab(ide, 0)
    ide.hide_trial_button()
    ide.shot(OUT / "overview.png")

    # Staleness: touch train.py, then the Issues and Provenance tabs.
    script = EXAMPLE / "scripts" / "train.py"
    original = script.read_bytes()
    try:
        script.write_bytes(original + b"\n")
        ide.later(f"com.intellij.openapi.vfs.LocalFileSystem.getInstance().refreshAndFindFileByPath('{script}').refresh(false, false)")
        time.sleep(4)
        ide.action("Acadus.ReindexProject")
        time.sleep(4)
        select_tab(ide, 2)
        ide.shot(OUT / "issues.png")
        select_tab(ide, 1)
        ide.later(f"""
            var tw = com.intellij.openapi.wm.ToolWindowManager.getInstance({ide.PROJECT}).getToolWindow("Acadus")
            function find(c) {{ if (c instanceof javax.swing.JTree) return c; if (c instanceof java.awt.Container) {{ var k = c.getComponents(); for (var i = 0; i < k.length; i++) {{ var f = find(k[i]); if (f) return f }} }} return null }}
            var tree = find(tw.getContentManager().getSelectedContent().getComponent())
            tree.collapseRow(0)""")
        time.sleep(1.5)
        ide.shot(OUT / "provenance.png")
    finally:
        script.write_bytes(original)
        ide.later(f"com.intellij.openapi.vfs.LocalFileSystem.getInstance().refreshAndFindFileByPath('{script}').refresh(false, false)")
        time.sleep(3)
        ide.action("Acadus.ReindexProject")

    # The Zotero tab on the Demo collection. Only My Library > Demo is left in the tree, so the
    # screenshot shows none of the account's other collections or group libraries.
    prepare(ide)
    ide.tool_window("Acadus")
    time.sleep(3)
    # Maximized over the editor area, which the tab's three panes need.
    ide.later(f"""var twm = com.intellij.openapi.wm.ToolWindowManager.getInstance({ide.PROJECT})
                  twm.setMaximized(twm.getToolWindow('Acadus'), true)""")
    select_tab(ide, 4)
    time.sleep(4)
    ide.hide_trial_button()
    ide.later(f"""
        var tw = com.intellij.openapi.wm.ToolWindowManager.getInstance({ide.PROJECT}).getToolWindow("Acadus")
        function find(c) {{ if (c instanceof javax.swing.JTree) return c; if (c instanceof java.awt.Container) {{ var k = c.getComponents(); for (var i = 0; i < k.length; i++) {{ var f = find(k[i]); if (f) return f }} }} return null }}
        var tree = find(tw.getContentManager().getSelectedContent().getComponent())
        var root = tree.getModel().getRoot(), demo = null
        for (var i = root.getChildCount() - 1; i >= 0; i--) {{
            var lib = root.getChildAt(i)
            if (lib.getUserObject().isGroup()) {{ root.remove(i); continue }}
            for (var j = lib.getChildCount() - 1; j >= 0; j--) {{
                if (String(lib.getChildAt(j).getUserObject().getName()) == "Demo") demo = lib.getChildAt(j); else lib.remove(j)
            }}
        }}
        tree.getModel().reload()
        tree.expandRow(0)
        if (demo != null) tree.setSelectionPath(new javax.swing.tree.TreePath(demo.getPath()))""")
    time.sleep(5)
    ide.shot(OUT / "zotero.png", target="toolwindow:Acadus")
    ide.later(f"""var twm = com.intellij.openapi.wm.ToolWindowManager.getInstance({ide.PROJECT})
                  twm.setMaximized(twm.getToolWindow('Acadus'), false)""")

    # The knowledge base tab: Today, then a paper.
    prepare(ide)
    open_kb(ide)
    time.sleep(18)
    ide.hide_trial_button()
    ide.shot(OUT / "knowledge-base.png")
    open_kb(ide, "paper/kingma2014adammethod-nva5f4")
    time.sleep(5)
    ide.shot(OUT / "knowledge-base-paper.png")

    # Dialogs.
    prepare(ide)
    for name, action in [("initialize", "Acadus.InitializeProject")]:
        ide.action(action)
        time.sleep(5)
        ide.shot(OUT / f"{name}.png", target="dialog")
        close_dialogs(ide)
        time.sleep(3)
    shrink(OUT)
    print("wrote", sorted(p.name for p in OUT.glob("*.png")))


def shrink(folder: Path) -> None:
    """2160 pixels wide at most and a 256-colour palette: about 60 percent smaller, and
    still sharp. Needs Pillow; without it the full-size captures are kept."""
    try:
        from PIL import Image
    except ImportError:
        print("Pillow is not installed; keeping full-size screenshots")
        return
    for path in folder.glob("*.png"):
        if path.name.startswith("logo"):
            continue
        im = Image.open(path).convert("RGB")
        if im.width > 2160:
            im = im.resize((2160, round(im.height * 2160 / im.width)), Image.LANCZOS)
        im.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(path, optimize=True)


if __name__ == "__main__":
    sys.exit(main())
