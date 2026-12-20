"""docs/agents/kb/cli.md and docs/agents/kb/server.md name every command and long option the parser defines.

The parser in `acadus_kb.cli.build_parser` is the source of truth. A command
or option added there without a line in the docs fails here."""
from __future__ import annotations

import argparse
import re
from pathlib import Path

from acadus_kb.cli import build_parser

DOCS = Path(__file__).resolve().parents[2] / "docs" / "agents" / "kb"
GLOBAL_OPTIONS = ("--kb", "-q", "--version")


def subcommands(parser: argparse.ArgumentParser) -> dict[str, argparse.ArgumentParser]:
    for action in parser._actions:
        if isinstance(action, argparse._SubParsersAction):
            return dict(action.choices)
    return {}


def long_options(parser: argparse.ArgumentParser) -> list[str]:
    """The long options a user can type, without the suppressed and the help ones."""
    out = []
    for action in parser._actions:
        if action.help is argparse.SUPPRESS or isinstance(action, argparse._HelpAction):
            continue
        out += [o for o in action.option_strings if o.startswith("--")]
    return out


def table_rows(text: str) -> list[str]:
    return [line for line in text.splitlines() if line.startswith("| `")]


def first_cell(row: str) -> str:
    return re.split(r"(?<!\\)\|", row)[1]


def test_every_command_and_long_option_is_in_cli_md():
    text = (DOCS / "cli.md").read_text(encoding="utf-8")
    rows = [r for r in table_rows(text)]
    root = build_parser()
    problems = []
    for opt in GLOBAL_OPTIONS:
        if opt not in text:
            problems.append(f"global option {opt} is not mentioned in cli.md")
    for name, sub in subcommands(root).items():
        mine = [r for r in rows if re.match(rf"\s*{re.escape(name)}\b", first_cell(r).replace("`", " "))]
        if not mine:
            problems.append(f"command `{name}` has no row in cli.md")
            continue
        if name == "server":
            continue  # the admin commands are in server.md, checked below
        # `contribute paper` and `contribute concept` have their own options.
        options = set(long_options(sub))
        for inner in subcommands(sub).values():
            options |= set(long_options(inner))
        joined = " ".join(mine)
        for opt in sorted(options - {"--kb", "--quiet"}):
            if not re.search(rf"{re.escape(opt)}(?![\w-])", joined):
                problems.append(f"`{name}` option {opt} is not in its cli.md rows")
        for inner_name in subcommands(sub):
            if inner_name not in joined:
                problems.append(f"`{name} {inner_name}` is not in its cli.md rows")
    assert not problems, "\n".join(problems)


def leaf_paths(parser: argparse.ArgumentParser, prefix: tuple[str, ...] = ()):
    subs = subcommands(parser)
    if not subs:
        yield prefix, parser
        return
    for name, inner in subs.items():
        yield from leaf_paths(inner, prefix + (name,))


def test_every_server_admin_command_and_option_is_in_server_md():
    text = (DOCS / "server.md").read_text(encoding="utf-8")
    rows = [first_cell(r).replace("`", " ").replace(",", " ") for r in table_rows(text) if first_cell(r).strip().startswith("`server ")]
    server = subcommands(build_parser())["server"]
    problems = []
    for path, leaf in leaf_paths(server, ("server",)):
        words = set(path)
        row = next((r for r in rows if words <= set(r.split()) | {"server"} and path[-1] in r.split()), None)
        if row is None:
            problems.append(f"`{' '.join(path)}` has no row in the admin CLI table of server.md")
            continue
        for opt in long_options(leaf):
            if opt != "--config" and not re.search(rf"{re.escape(opt)}(?![\w-])", row):
                problems.append(f"`{' '.join(path)}` option {opt} is not in its row")
    assert "--config" in text
    assert not problems, "\n".join(problems)
