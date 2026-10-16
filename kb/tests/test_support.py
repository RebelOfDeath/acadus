"""Small helpers shared by test packages that call the CLI."""
import json

from acadus_kb.cli import main


def cli(capsys, kb, *argv):
    code = main(["-q", "--kb", str(kb.root), *argv])
    out = capsys.readouterr().out.strip().splitlines()
    return {**json.loads(out[-1]), "_exit": code}
