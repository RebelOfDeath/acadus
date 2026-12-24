"""Tests for sync-setup-catalogue.py and the list of features. Run: python3 -m unittest discover -s scripts"""

import importlib.util
import json
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent

spec = importlib.util.spec_from_file_location("sync_setup_catalogue", HERE / "sync-setup-catalogue.py")
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)

JOBS = ["numbers", "references", "figures", "papers", "experiments", "overleaf"]


class SetupCatalogue(unittest.TestCase):
    def setUp(self):
        self.catalogue = json.loads(sync.SOURCE.read_text(encoding="utf-8"))

    def test_every_copy_is_current(self):
        for path, text in sync.outputs().items():
            self.assertEqual(path.read_text(encoding="utf-8"), text, f"run {sync.__file__}")

    def test_the_first_question_has_the_six_jobs(self):
        self.assertEqual([f["id"] for f in self.catalogue["features"] if f["group"] == "job"], JOBS)

    def test_every_feature_has_one_action_on_each_surface(self):
        ids = [feature["id"] for feature in self.catalogue["features"]]
        self.assertEqual(len(ids), len(set(ids)))
        for feature in self.catalogue["features"]:
            with self.subTest(feature["id"]):
                self.assertIn(feature["group"], ("job", "more"))
                self.assertTrue(feature["vscode"]["start"]["command"].startswith("acadus."))
                self.assertTrue(feature["jetbrains"]["start"]["action"].startswith("Acadus."))
                for key in ("title", "summary", "topic", "cli", "agent"):
                    self.assertTrue(feature[key], key)

    def test_every_need_is_described(self):
        for feature in self.catalogue["features"]:
            for need in feature["needs"]:
                self.assertIn(need, self.catalogue["needs"])

    def test_a_command_without_the_markers_fails(self):
        with self.assertRaises(SystemExit):
            sync.with_table("no markers", self.catalogue)


if __name__ == "__main__":
    unittest.main()
