"""Guards that keep the documentation consistent with the code.

Every configuration key, every server.toml key, every relative link, and the
prose rules (no em or en dashes) are checked here against the agent reference in
`docs/agents/`; the command line is checked in test_docs_cli.py."""
from __future__ import annotations

import inspect
import re
import tomllib
from pathlib import Path

import pytest

from acadus_kb import config as kb_config
from acadus_kb.server import config as server_config

ROOT = Path(__file__).resolve().parents[1]
# The Claude Code plugin of acadus-kb lives in the repository's claude/ folder.
PLUGIN = ROOT.parent / "claude" / "acadus-kb"
PACKAGE = ROOT / "src" / "acadus_kb"
DOCS = ROOT.parent / "docs" / "agents"
KB_DOCS = DOCS / "kb"
DOC_PAGES = sorted(DOCS.rglob("*.md"))


def page_id(path: Path) -> str:
    return str(path.relative_to(DOCS)) if path.is_relative_to(DOCS) else path.name


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


# Configuration -----------------------------------------------------------------------

# Tables whose children the user names, not the code.
OPEN_TABLES = {"pricing", "acquire.publisher_headers"}


def default_keys(node: dict, prefix: str = "") -> list[str]:
    out = []
    for key, value in node.items():
        dotted = f"{prefix}{key}"
        if isinstance(value, dict) and value and dotted not in OPEN_TABLES:
            out += default_keys(value, dotted + ".")
        else:
            out.append(dotted)
    return out


def test_every_config_default_is_in_configuration_md():
    text = read(KB_DOCS / "configuration.md")
    missing = []
    for key in default_keys(kb_config.DEFAULTS):
        if key == "pricing":
            found = "pricing.\"<model>\"" in text
        elif key == "upstreams":
            found = "[[upstreams]]" in text
        else:
            found = f"`{key}`" in text
        if not found:
            missing.append(key)
    assert not missing, f"keys in config.DEFAULTS that docs/agents/kb/configuration.md does not name: {missing}"


def server_toml_keys() -> set[str]:
    """Every `table.key` the server config reads, found in `from_dict`, plus the template's."""
    keys = set()
    source = inspect.getsource(server_config.from_dict)
    tables = {"srv": "server", "auth": "auth", "jobs": "jobs", "export": "export", "prov": "provider",
              "cache": "cache", "limits": "limits", "oidc": "auth.oidc"}
    for var, table in tables.items():
        for key in re.findall(rf"\b{var}\.get\(\"(\w+)\"", source):
            keys.add(f"{table}.{key}")
        for key in re.findall(rf"\b{var}\[\"(\w+)\"\]", source):
            keys.add(f"{table}.{key}")
    template = tomllib.loads(server_config.TEMPLATE.format(data_dir="data", mode="token"))

    def walk(node, prefix=""):
        for key, value in node.items():
            if isinstance(value, dict):
                walk(value, f"{prefix}{key}.")
            else:
                keys.add(f"{prefix}{key}")
    walk(template)
    keys.add("provider.extra_headers")
    return keys - {"auth.oidc"}


def test_every_server_toml_key_is_in_server_md():
    text = read(KB_DOCS / "server.md")
    cells = [re.split(r"(?<!\\)\|", line)[1] for line in text.splitlines() if line.startswith("| `")]
    tokens = [re.findall(r"`([^`]+)`", cell) for cell in cells]
    keys = server_toml_keys()
    assert len(keys) > 40
    missing = []
    for key in sorted(keys):
        table, _, name = key.rpartition(".")
        # A cell may list several keys of one table: `provider.model_card`, `model_light`.
        if not any(key in row or (name in row and any(t.startswith(table + ".") for t in row)) for row in tokens):
            missing.append(key)
    assert not missing, f"server.toml keys that docs/agents/kb/server.md does not name: {missing}"


# Links and images --------------------------------------------------------------------

LINK = re.compile(r"!?\[[^\]]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")


def anchors(text: str) -> set[str]:
    out = set()
    for line in text.splitlines():
        m = re.match(r"#{1,6}\s+(.*?)\s*$", line)
        if m:
            slug = re.sub(r"[^\w\s-]", "", m.group(1).lower().replace("`", "")).strip()
            out.add(re.sub(r"[\s]+", "-", slug))
    return out


@pytest.mark.parametrize("page", [ROOT / "README.md", ROOT / "CHANGELOG.md", *DOC_PAGES], ids=page_id)
def test_relative_links_and_images_resolve(page):
    text = read(page)
    text = re.sub(r"```.*?```", "", text, flags=re.S)
    bad = []
    for target in LINK.findall(text):
        if re.match(r"^[a-z][a-z0-9+.-]*:", target):
            continue
        path, _, anchor = target.partition("#")
        dest = (page.parent / path).resolve() if path else page
        if not dest.exists():
            bad.append(target)
        elif anchor and dest.suffix == ".md" and anchor not in anchors(read(dest)):
            bad.append(target)
    for img in re.findall(r'<img [^>]*src="([^"]+)"', text):
        if not re.match(r"^[a-z]+:", img) and not (page.parent / img).exists():
            bad.append(img)
    assert not bad, f"{page.name} links to things that do not exist: {bad}"


FRONT_MATTER_KEYS = ["title", "order", "description", "section"]


@pytest.mark.parametrize("page", DOC_PAGES, ids=page_id)
def test_every_page_has_front_matter(page):
    """The site and llms.txt read these four keys from every page."""
    m = re.match(r"---\n(.*?)\n---\n", read(page), flags=re.S)
    assert m, f"{page.name} has no front matter"
    lines = m.group(1).splitlines()
    assert [line.split(":")[0] for line in lines] == FRONT_MATTER_KEYS
    values = dict(line.split(": ", 1) for line in lines)
    assert values["order"].isdigit()
    assert values["title"].strip() and values["description"].strip() and values["section"].strip()
    assert ": " not in values["description"], "a colon and space in the description breaks YAML"


def test_the_index_links_every_page():
    index = read(DOCS / "index.md")
    missing = [str(p.relative_to(DOCS)) for p in DOC_PAGES if p.name != "index.md" and p.relative_to(DOCS).as_posix() not in index]
    assert not missing, f"docs/agents/index.md does not link: {missing}"


# Prose -------------------------------------------------------------------------------

DASHES = ("\u2014", "\u2013")


def prose_files() -> list[Path]:
    files = [ROOT / "README.md", ROOT / "CHANGELOG.md", *DOC_PAGES]
    files += sorted((PACKAGE / "assets" / "prompts").glob("*.md"))
    files += sorted((PACKAGE / "assets" / "web").glob("*.js")) + sorted((PACKAGE / "assets" / "server").glob("*.js"))
    files += [PACKAGE / "assets" / "web" / "index.html"]
    files += sorted((PLUGIN / "skills").rglob("*.md"))
    return files


# No exceptions today. A file that must quote a dash (a bibliographic range in data, a
# code sample) is listed here with the reason, never skipped silently.
DASH_EXCEPTIONS: dict[str, str] = {}


def label(path: Path) -> str:
    """The path relative to the package, or to the repository for the plugin's files."""
    base = ROOT if path.is_relative_to(ROOT) else ROOT.parent
    return str(path.relative_to(base))


@pytest.mark.parametrize("path", prose_files(), ids=label)
def test_no_em_or_en_dashes(path):
    if label(path) in DASH_EXCEPTIONS:
        pytest.skip(DASH_EXCEPTIONS[label(path)])
    hits = [f"{n}: {line.strip()[:90]}" for n, line in enumerate(read(path).splitlines(), 1)
            if any(d in line for d in DASHES)]
    assert not hits, "dashes in " + path.name + ":\n" + "\n".join(hits[:10])


@pytest.mark.parametrize("path", [ROOT / "README.md", ROOT / "CHANGELOG.md", *DOC_PAGES], ids=page_id)
def test_no_double_hyphen_stand_ins_in_prose(path):
    """`--` is fine in a command, an option, or code; it is not a dash in a sentence."""
    text = re.sub(r"```.*?```", "", read(path), flags=re.S)
    text = re.sub(r"`[^`\n]*`", "", text)
    hits = [m.group(0) for m in re.finditer(r".{0,25}\s--\s.{0,25}", text)]
    hits += [m.group(0) for m in re.finditer(r"\w--\w", text) if "<" not in m.group(0)]
    assert not hits, f"double hyphens used as dashes in {path.name}: {hits[:5]}"


# Constructions the style rules rule out, and openers that announce a point.
BANNED = [r"\brather than\b", r"\bnot only\b", r"\bbut also\b", r"\bless about\b",
          r"(^|[.!?]\s+)(Notably|Importantly|Interestingly|Surprisingly|Most importantly),"]


@pytest.mark.parametrize("path", [ROOT / "README.md", ROOT / "CHANGELOG.md", *DOC_PAGES], ids=page_id)
def test_no_banned_constructions(path):
    text = re.sub(r"```.*?```", "", read(path), flags=re.S)
    hits = [m.group(0).strip() for pattern in BANNED for m in re.finditer(pattern, text, flags=re.M)]
    assert not hits, f"{path.name}: {hits[:5]}"


# The release ---------------------------------------------------------------------------

def test_every_place_that_records_the_version_agrees():
    import json

    from acadus_kb import __version__
    project = tomllib.loads(read(ROOT / "pyproject.toml"))["project"]["version"]
    plugin = json.loads(read(PLUGIN / ".claude-plugin" / "plugin.json"))["version"]
    lock = tomllib.loads(read(ROOT.parent / "uv.lock"))
    locked = next(p["version"] for p in lock["package"] if p["name"] == "acadus-kb")
    assert __version__ == project == plugin == locked
    assert f"## {project} (" in read(ROOT / "CHANGELOG.md"), "CHANGELOG has no section for this version"
