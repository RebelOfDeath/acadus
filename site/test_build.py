"""Tests of the docs generator: `python3 -m unittest discover -s site`. Needs the `markdown` package."""
import unittest

import build


class StrayTags(unittest.TestCase):
    def test_a_placeholder_outside_code_is_found_with_its_line(self):
        self.assertEqual(build.stray_tags("Text\n- Unknown stream '<s>'.\n- Plan <idea@n>, <user name>"),
                         [(2, "<s>"), (3, "<idea@n>"), (3, "<user name>")])

    def test_code_links_and_known_html_are_left_alone(self):
        text = "`<id>` and ``a ` <id>``\n\n```\n<id>\n```\n\n<https://acadus.io> <br> <a href=\"x\">x</a> 1 < 2 > 1"
        self.assertEqual(build.stray_tags(text), [])


class SeparateLists(unittest.TestCase):
    def test_a_list_under_a_paragraph_gets_a_blank_line(self):
        self.assertEqual(build.separate_lists("Errors:\n- a\n- b"), "Errors:\n\n- a\n- b")

    def test_lists_with_wrapped_items_and_code_stay_as_they_are(self):
        for text in ("- a\n  more\n- b", "- a\nlazy\n- b", "```\nx\n- y\n```", "a\n\n- b"):
            self.assertEqual(build.separate_lists(text), text)


if __name__ == "__main__":
    unittest.main()
