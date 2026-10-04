"""Drives the screenshot sandbox IDE (./gradlew screenshotIde) through the Robot Server
plugin's JavaScript endpoint on 127.0.0.1:8082, and captures windows by painting them
inside the IDE, so no screen-recording permission is needed.

    from ide import IDE
    ide = IDE()
    ide.action("Acadus.RegenerateAllStale")
    ide.shot("docs/images/stale.png")

Scripts run in the IDE's Rhino engine with the IDE's classes; plugin classes are reached
through the plugin's class loader (see `acadus_class`)."""
from __future__ import annotations

import json
import time
import urllib.request
from pathlib import Path

ROBOT = "http://127.0.0.1:8082"


class IDE:
    def __init__(self, robot: str = ROBOT):
        self.robot = robot

    # --- Transport ---------------------------------------------------------------------

    def js(self, script: str, edt: bool = False, timeout: int = 120) -> dict:
        """Runs [script]; raises on a script error. Wrap the body in a function to keep its
        variables out of the engine's shared global scope."""
        body = json.dumps({"script": script, "runInEdt": edt}).encode()
        req = urllib.request.Request(self.robot + "/js/execute", data=body, headers={"Content-Type": "application/json"})
        res = json.loads(urllib.request.urlopen(req, timeout=timeout).read())
        if res.get("status") != "SUCCESS":
            raise RuntimeError(res.get("message", res))
        return res

    def value(self, expression: str, edt: bool = False) -> str:
        """Evaluates a JavaScript expression in the IDE and returns it as a string."""
        out = Path("/tmp/acadus-ide-value.txt")
        out.unlink(missing_ok=True)
        self.js(f"""(function() {{
            var v = (function() {{ {expression} }})()
            var w = new java.io.FileWriter("{out}"); w.write(String(v)); w.close()
        }})()""", edt=edt)
        return out.read_text()

    def later(self, body: str, any_modality: bool = False) -> None:
        """Runs [body] on the EDT through invokeLater, with the write-intent lock that model
        changes need, and returns at once. [any_modality] lets it run while a modal dialog is
        open, which closing or inspecting that dialog needs."""
        modality = ", com.intellij.openapi.application.ModalityState.any()" if any_modality else ""
        self.js(f"""(function() {{
            com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater(
                new java.lang.Runnable({{ run: function() {{ {body} }} }}){modality})
        }})()""")

    def wait_until(self, expression: str, timeout: float = 60, interval: float = 1) -> None:
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                if self.value(expression) == "true":
                    return
            except RuntimeError:
                pass
            time.sleep(interval)
        raise TimeoutError(expression)

    # --- IDE helpers -------------------------------------------------------------------

    PROJECT = "com.intellij.openapi.project.ProjectManager.getInstance().getOpenProjects()[0]"

    def acadus_class(self, name: str) -> str:
        """A JavaScript expression for an Acadus class, loaded through the plugin's class loader."""
        return ("com.intellij.ide.plugins.PluginManagerCore.getPlugin("
                "com.intellij.openapi.extensions.PluginId.getId('com.jetbrains.acadus'))"
                f".getPluginClassLoader().loadClass('{name}')")

    def open_project(self, path: str) -> None:
        self.later(f"""
            var pm = com.intellij.openapi.project.ProjectManager.getInstance()
            var open = pm.getOpenProjects()
            for (var i = 0; i < open.length; i++) pm.closeAndDispose(open[i])
            com.intellij.ide.impl.ProjectUtil.openOrImport(java.nio.file.Paths.get("{path}"), null, true)""")
        self.wait_until(f"var ps = com.intellij.openapi.project.ProjectManager.getInstance().getOpenProjects(); "
                        f"return ps.length == 1 && ps[0].getBasePath() == '{path}'", timeout=120)
        self.wait_smart()

    def wait_smart(self, timeout: float = 300) -> None:
        self.wait_until(f"return !com.intellij.openapi.project.DumbService.isDumb({self.PROJECT})", timeout=timeout)

    def action(self, action_id: str) -> None:
        """Performs an action as if from the IDE frame, so its event carries the project."""
        self.later(f"""
            var am = com.intellij.openapi.actionSystem.ActionManager.getInstance()
            var a = am.getAction("{action_id}")
            var frame = com.intellij.openapi.wm.WindowManager.getInstance().getFrame({self.PROJECT})
            am.tryToExecute(a, null, frame.getRootPane(), "MainMenu", true)""")

    def open_file(self, relative: str, line: int | None = None) -> None:
        caret = ""
        if line is not None:
            caret = f"""
                var e = fem.getSelectedTextEditor()
                if (e != null) {{
                    var off = e.getDocument().getLineStartOffset({line - 1})
                    e.getCaretModel().moveToOffset(off)
                    e.getScrollingModel().scrollTo(e.offsetToLogicalPosition(off), com.intellij.openapi.editor.ScrollType.CENTER)
                }}"""
        self.later(f"""
            var p = {self.PROJECT}
            var vf = com.intellij.openapi.vfs.LocalFileSystem.getInstance().refreshAndFindFileByPath(p.getBasePath() + "/{relative}")
            var fem = com.intellij.openapi.fileEditor.FileEditorManager.getInstance(p)
            fem.openFile(vf, true)
            {caret}""")

    def close_all_editors(self) -> None:
        self.later(f"""
            var fem = com.intellij.openapi.fileEditor.FileEditorManager.getInstance({self.PROJECT})
            var files = fem.getOpenFiles()
            for (var i = 0; i < files.length; i++) fem.closeFile(files[i])""")

    def tool_window(self, tool_id: str, show: bool = True) -> None:
        verb = "activate(null)" if show else "hide(null)"
        self.later(f"com.intellij.openapi.wm.ToolWindowManager.getInstance({self.PROJECT}).getToolWindow('{tool_id}').{verb}")

    def hide_all_tool_windows(self) -> None:
        self.later(f"""
            var twm = com.intellij.openapi.wm.ToolWindowManager.getInstance({self.PROJECT})
            var ids = twm.getToolWindowIds()
            for (var i = 0; i < ids.length; i++) {{ var t = twm.getToolWindow(ids[i]); if (t != null && t.isVisible()) t.hide(null) }}""")

    def frame_size(self, width: int, height: int) -> None:
        self.later(f"""
            var f = com.intellij.openapi.wm.WindowManager.getInstance().getFrame({self.PROJECT})
            f.setExtendedState(java.awt.Frame.NORMAL); f.setSize({width}, {height}); f.toFront()""")

    def expire_notifications(self) -> None:
        self.later(f"""
            var ns = com.intellij.notification.NotificationsManager.getNotificationsManager()
                .getNotificationsOfType(com.intellij.notification.Notification, {self.PROJECT})
            for (var i = 0; i < ns.length; i++) ns[i].expire()""")

    def hide_trial_button(self) -> None:
        """Hides PyCharm's free-tier "Unlock Pro" button, which a licensed IDE never shows."""
        self.later(f"""
            function walk(c) {{
                if (String(c.getClass().getName()).indexOf("TrialStateButton") >= 0) c.setVisible(false)
                if (c instanceof java.awt.Container) {{ var k = c.getComponents(); for (var i = 0; i < k.length; i++) walk(k[i]) }}
            }}
            walk(com.intellij.openapi.wm.WindowManager.getInstance().getFrame({self.PROJECT}))""")

    # --- Capture -----------------------------------------------------------------------

    def shot(self, path: str | Path, target: str = "frame", scale: int = 2) -> Path:
        """Paints the project frame, the topmost showing dialog (target="dialog"), or one tool
        window with its header (target="toolwindow:<id>") into a PNG at [scale] times its size."""
        path = Path(path).resolve()
        path.parent.mkdir(parents=True, exist_ok=True)
        self.js(f"""(function() {{
            var w = null
            if ("{target}".indexOf("toolwindow:") == 0) {{
                // The tool window's own decorated component, header included.
                var tw = com.intellij.openapi.wm.ToolWindowManager.getInstance({self.PROJECT}).getToolWindow("{target}".substring(11))
                var c = tw.getComponent()
                while (c.getParent() != null && !(c.getParent() instanceof javax.swing.JLayeredPane) && String(c.getClass().getName()).indexOf("InternalDecorator") < 0) c = c.getParent()
                w = c
            }} else if ("{target}" == "dialog") {{
                var all = java.awt.Window.getWindows()
                for (var i = 0; i < all.length; i++) {{ var c = all[i]; if (c.isShowing() && c instanceof java.awt.Dialog) w = c }}
                if (w == null) throw "no dialog is showing"
            }} else {{
                w = com.intellij.openapi.wm.WindowManager.getInstance().getFrame({self.PROJECT})
            }}
            var s = {scale}
            var img = new java.awt.image.BufferedImage(w.getWidth() * s, w.getHeight() * s, java.awt.image.BufferedImage.TYPE_INT_ARGB)
            var g = img.createGraphics(); g.scale(s, s); w.paint(g); g.dispose()
            javax.imageio.ImageIO.write(img, "png", new java.io.File("{path}"))
        }})()""", edt=True)
        return path


def close_dialogs(ide: IDE) -> None:
    """Closes every showing dialog, as Cancel would."""
    ide.later("""
        var all = java.awt.Window.getWindows()
        for (var i = 0; i < all.length; i++) {
            var w = all[i]
            if (w.isShowing() && w instanceof java.awt.Dialog) {
                var d = com.intellij.openapi.ui.DialogWrapper.findInstance(w.getRootPane())
                if (d != null) d.close(1); else w.dispose()
            }
        }""", any_modality=True)
