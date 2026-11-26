"""Renders README.md and docs/user/*.md into the documentation site.

    python3 site/build.py [--out build/site]

Needs the `markdown` package. Links between pages become .html links, links to other files in the
repository point at GitHub, and the bundled fonts are copied in, so the site renders the same offline. The
layout and typography are those of the documentation site of the Acadus plugin, which this one links to.
The page list below is the list of the help topics in `packages/extension/src/help/docs.ts`; a unit test
fails when a page of docs/user is missing from it.

The build fails when a link between pages or to a section of a page does not resolve."""
from __future__ import annotations

import argparse
import html
import json
import re
import shutil
import sys
from pathlib import Path

import markdown

ROOT = Path(__file__).resolve().parents[1]
REPO = "https://github.com/JetBrains-Research/acadus-vscode"
SIBLING = ("Acadus for PyCharm", "https://github.com/JetBrains-Research/acadus")

PAGES = [
    ("index", "README.md", "Overview"),
    ("getting-started", "docs/user/getting-started.md", "Getting started"),
    ("concepts", "docs/user/concepts.md", "Concepts"),
    ("artifacts", "docs/user/artifacts.md", "Artifacts"),
    ("running", "docs/user/running.md", "Running producers"),
    ("experiments", "docs/user/experiments.md", "Experiments"),
    ("manifest", "docs/user/manifest.md", "Manifest"),
    ("manuscript", "docs/user/manuscript.md", "Manuscript"),
    ("templates", "docs/user/templates.md", "Templates"),
    ("overleaf", "docs/user/overleaf.md", "Overleaf"),
    ("references", "docs/user/references.md", "References"),
    ("knowledge-base", "docs/user/knowledge-base.md", "Knowledge base"),
    ("ideation", "docs/user/ideation.md", "Ideas and results"),
    ("implementation", "docs/user/implementation.md", "Implementation"),
    ("ai-rewrites", "docs/user/ai-rewrites.md", "AI rewrites"),
    ("agents", "docs/user/agents.md", "Agents"),
    ("settings", "docs/user/settings.md", "Settings"),
    ("troubleshooting", "docs/user/troubleshooting.md", "Troubleshooting"),
    ("coming-from-pycharm", "docs/user/coming-from-pycharm.md", "Coming from PyCharm"),
]

TEMPLATE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<link rel="stylesheet" href="fonts/fonts.css">
<link rel="stylesheet" href="site.css">
</head>
<body class="{body_class}">
<div class="page">
<nav class="rail" aria-label="Documentation">
  <a class="brand" href="index.html"><span class="word">Acadus<span>.</span></span><span class="sub">VS Code extension {version} docs</span></a>
  {nav}
  <div class="rail-foot"><a href="{sibling_url}">{sibling}</a><br><a href="{repo}">source on GitHub</a><br>Apache 2.0 licensed</div>
</nav>
<main>
  <article class="doc">
    <div class="eyebrow"><b>{label}</b><span>{source}</span></div>
    {body}
  </article>
  {pager}
</main>
</div>
</body>
</html>
"""


def page_for(path: str) -> str | None:
    for slug, src, _ in PAGES:
        if path == src:
            return slug
    return None


def rewrite_link(target: str, source: str) -> str:
    if re.match(r"^[a-z]+:|^#|^mailto:", target):
        return target
    path, _, anchor = target.partition("#")
    base = Path(source).parent
    resolved = (base / path).as_posix() if path else source
    resolved = re.sub(r"(^|/)\./", r"\1", resolved)
    while "/../" in f"/{resolved}":
        resolved = re.sub(r"[^/]+/\.\./", "", resolved, count=1)
    slug = page_for(resolved)
    if slug:
        return f"{slug}.html" + (f"#{anchor}" if anchor else "")
    kind = "tree" if not Path(resolved).suffix else "blob"
    return f"{REPO}/{kind}/main/{resolved}" + (f"#{anchor}" if anchor else "")


def github_slug(value: str, separator: str) -> str:
    """The id GitHub gives a heading, so anchors written for the repository view work on the site."""
    text = re.sub(r"<[^>]+>|`", "", value).strip().lower()
    return re.sub(r"\s", separator, re.sub(r"[^\w\s-]", "", text))


def render(src: str) -> tuple[str, str]:
    text = (ROOT / src).read_text(encoding="utf-8")
    text = re.sub(r"<!--.*?-->\n?", "", text, flags=re.S)
    md = markdown.Markdown(
        extensions=["tables", "fenced_code", "toc"],
        extension_configs={"toc": {"permalink": "#", "permalink_class": "anchor", "slugify": github_slug}},
    )
    # GitHub renders an escaped pipe inside a table's code span as a pipe; python-markdown keeps the backslash.
    body = md.convert(text).replace("\\|", "|")
    body = re.sub(
        r'(href|src)="([^"]+)"',
        lambda m: f'{m.group(1)}="{rewrite_link(html.unescape(m.group(2)), src)}"',
        body,
    )
    title = re.search(r"<h1[^>]*>(.*?)</h1>", body, re.S)
    return body, re.sub(r"<[^>]+>", "", title.group(1)).strip() if title else src


def extension_version() -> str:
    manifest = json.loads((ROOT / "packages" / "extension" / "package.json").read_text(encoding="utf-8"))
    return str(manifest.get("version", "dev"))


def check_links(out: Path) -> list[str]:
    """Every link to a page of the site, and every anchor on it, must exist."""
    ids: dict[str, set[str]] = {}
    for slug, _, _ in PAGES:
        ids[f"{slug}.html"] = set(re.findall(r'id="([^"]+)"', (out / f"{slug}.html").read_text(encoding="utf-8")))
    broken: list[str] = []
    for slug, _, _ in PAGES:
        text = (out / f"{slug}.html").read_text(encoding="utf-8")
        for href in re.findall(r'href="([^"]+)"', text):
            page, _, anchor = href.partition("#")
            if re.match(r"^[a-z]+:", href) or href.startswith("fonts/") or href.endswith(".css"):
                continue
            target = page or f"{slug}.html"
            if target not in ids:
                broken.append(f"{slug}.html: {href} (no such page)")
            elif anchor and anchor not in ids[target]:
                broken.append(f"{slug}.html: {href} (no such section)")
    return broken


def build(out: Path) -> int:
    version = extension_version()
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(ROOT / "site" / "fonts", out / "fonts")
    shutil.copy(ROOT / "site" / "site.css", out / "site.css")
    (out / ".nojekyll").write_text("")
    for i, (slug, src, label) in enumerate(PAGES):
        body, title = render(src)
        nav = "\n  ".join(
            f'<a class="nav" href="{s}.html"{" aria-current=\"page\"" if s == slug else ""}>'
            f'<span class="n">{j + 1:02d}</span><span class="w">{html.escape(lab)}</span></a>'
            for j, (s, _, lab) in enumerate(PAGES)
        )
        prev_, next_ = (PAGES[i - 1] if i else None), (PAGES[i + 1] if i + 1 < len(PAGES) else None)
        pager = (
            '<nav class="pager">'
            + (f'<a href="{prev_[0]}.html"><span>previous</span>{html.escape(prev_[2])}</a>' if prev_ else "<span></span>")
            + (f'<a href="{next_[0]}.html" style="text-align:right"><span>next</span>{html.escape(next_[2])}</a>' if next_ else "")
            + "</nav>"
        )
        (out / f"{slug}.html").write_text(
            TEMPLATE.format(
                title=html.escape("Acadus for VS Code" if slug == "index" else f"{title}: Acadus"),
                body_class="home" if slug == "index" else "",
                version=version,
                nav=nav,
                repo=REPO,
                sibling=html.escape(SIBLING[0]),
                sibling_url=SIBLING[1],
                label=html.escape(label),
                source=html.escape(src),
                body=body,
                pager=pager,
            ),
            encoding="utf-8",
        )
    broken = check_links(out)
    if broken:
        print("Broken links:\n  " + "\n  ".join(broken), file=sys.stderr)
        return 1
    print(f"built {len(PAGES)} pages into {out}")
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    ap.add_argument("--out", default=str(ROOT / "build" / "site"))
    sys.exit(build(Path(ap.parse_args().out)))
