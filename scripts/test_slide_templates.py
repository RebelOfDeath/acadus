"""Tests for sync-slide-templates.py. Run: python3 -m unittest discover -s scripts"""

import importlib.util
import json
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent

spec = importlib.util.spec_from_file_location("sync_slide_templates", HERE / "sync-slide-templates.py")
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)


class SlideTemplates(unittest.TestCase):
    def test_the_copy_is_current(self):
        wanted = sync.outputs()
        for path, data in wanted.items():
            self.assertTrue(path.is_file(), path)
            self.assertEqual(path.read_bytes(), data, f"run {sync.__file__}")
        self.assertEqual(sync.extra(wanted), [])

    def test_every_template_is_listed_with_its_deck(self):
        listed = json.loads((sync.TARGET / "files.json").read_text("utf-8"))
        self.assertEqual(set(listed), {p.name for p in sync.SOURCE.iterdir() if p.is_dir()})
        for files in listed.values():
            self.assertIn("main.tex", files)


if __name__ == "__main__":
    unittest.main()
