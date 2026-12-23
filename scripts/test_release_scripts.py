"""Tests for check-versions.py and release-notes.py. Run: python3 -m unittest discover -s scripts"""

import importlib.util
import io
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

HERE = Path(__file__).resolve().parent


def load(name: str):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


check = load("check-versions")
notes = load("release-notes")


def run(argv):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        code = check.main(argv)
    return code, out.getvalue(), err.getvalue()


class CheckVersions(unittest.TestCase):
    def test_the_repository_versions_agree(self):
        code, out, err = run([])
        self.assertEqual(code, 0, err)
        self.assertIn("ok:", out)

    def test_quiet_prints_only_the_version(self):
        code, out, _ = run(["--quiet"])
        self.assertEqual(code, 0)
        self.assertRegex(out.strip(), r"^\d+\.\d+\.\d+")

    def test_a_tag_must_be_v_plus_the_version(self):
        _, version, _ = run(["--quiet"])
        version = version.strip()
        self.assertEqual(run(["--tag", f"v{version}"])[0], 0)
        code, _, err = run(["--tag", f"kb-v{version}"])
        self.assertEqual(code, 1)
        self.assertIn("is not v" + version, err)

    def test_a_different_version_in_one_place_fails(self):
        original = check.sources

        def changed():
            items = original()
            items[0] = (items[0][0], lambda: "0.0.1")
            return items

        check.sources = changed
        try:
            code, _, err = run([])
        finally:
            check.sources = original
        self.assertEqual(code, 1)
        self.assertIn("the versions differ", err)

    def test_the_plugin_manifests_are_checked(self):
        labels = [label for label, _ in check.sources()]
        self.assertIn("claude/acadus/.claude-plugin/plugin.json", labels)
        self.assertIn("codex/acadus/plugin.json", labels)

    def test_the_diagram_engine_package_is_checked(self):
        labels = [label for label, _ in check.sources()]
        self.assertIn("vscode/packages/tikz-engine/package.json", labels)
        self.assertIn("vscode/package-lock.json (tikz-engine)", labels)

    def test_the_release_workflow_publishes_the_engine_before_the_cli_with_the_same_guards(self):
        workflow = (HERE.parent / ".github/workflows/release.yml").read_text(encoding="utf-8")
        publish = workflow[workflow.index("  publish-npm:") : workflow.index("  publish-jetbrains:")]
        self.assertIn("for package in tikz cli; do", publish)
        self.assertIn("is not on npm yet", publish)
        self.assertIn("is already on npm", publish)
        self.assertIn('npm publish "./npm-dist/acadus-io-$package-$VERSION.tgz"', publish)
        self.assertNotIn("NODE_AUTH_TOKEN", publish)

    def test_every_changelog_has_a_section_for_the_version(self):
        version = run(["--quiet"])[1].strip()
        for rel in check.CHANGELOGS:
            self.assertTrue(check.has_section(rel, version), rel)


class ReleaseNotes(unittest.TestCase):
    def test_section_of_either_heading_style(self):
        text = "# Changelog\n\n## [3.0.0] - Unreleased\n\nA\n\n### Added\n\n- x\n\n## [2.0.0] - 2026-01-01\n\nB\n"
        self.assertEqual(notes.section(text, "3.0.0"), "A\n\n### Added\n\n- x")
        text = "## 3.0.0 (unreleased)\n\nA\n\n## 2.1.0 (2026-01-01)\n\nB\n"
        self.assertEqual(notes.section(text, "3.0.0"), "A")
        self.assertEqual(notes.section(text, "2.1.0"), "B")
        self.assertIsNone(notes.section(text, "3.0"))


if __name__ == "__main__":
    unittest.main()
