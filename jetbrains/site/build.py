"""Renders README.md and docs/*.md into the documentation site.

    python3 site/build.py [--out build/site]

Needs the `markdown` package. Links between pages become .html links,
links to other files in the repository point at GitHub, and the bundled
fonts are copied in, so the site renders the same offline. The layout and
typography match the acadus-kb documentation site, which this one links to."""
from __future__ import annotations

import argparse
import html
import re
import shutil
from pathlib import Path

import markdown

ROOT = Path(__file__).resolve().parents[1]
REPO = "https://github.com/JetBrains-Research/acadus"
SIBLING = ("acadus-kb docs", "https://didactic-adventure-wn74pkr.pages.github.io/")

PAGES = [
    ("index", "README.md", "Overview"),
    ("getting-started", "docs/getting-started.md", "Getting started"),
    ("concepts", "docs/concepts.md", "Concepts"),
    ("artifacts", "docs/artifacts.md", "Artifacts"),
    ("running", "docs/running.md", "Running producers"),
    ("experiments", "docs/experiments.md", "Experiments"),
    ("manifest", "docs/manifest.md", "Manifest"),
    ("manuscript", "docs/manuscript.md", "Manuscript"),
    ("templates", "docs/templates.md", "Templates"),
    ("overleaf", "docs/overleaf.md", "Overleaf"),
    ("references", "docs/references.md", "References"),
    ("knowledge-base", "docs/knowledge-base.md", "Knowledge base"),
    ("ideation", "docs/ideation.md", "Ideas and results"),
    ("implementation", "docs/implementation.md", "Implementation"),
    ("ai-rewrites", "docs/ai-rewrites.md", "AI rewrites"),
    ("agents", "docs/agents.md", "Agents"),
    ("settings", "docs/settings.md", "Settings"),
    ("troubleshooting", "docs/troubleshooting.md", "Troubleshooting"),
]

# The home page's gallery: (file in docs/images, name, caption, spans both columns).
SCREENS = [
    ("overview.png", "Overview", "the project's status and every area of Acadus, next to the manuscript and its PDF", True),
    ("issues.png", "Issues", "what a change to the training script made stale, and why", False),
    ("provenance.png", "Provenance", "each producer's artifacts, with staleness inline", False),
    ("zotero.png", "Zotero", "a Zotero collection next to the references already in the .bib file", False),
    ("knowledge-base.png", "Knowledge base", "the papers behind the project as an acadus-kb graph, in an editor tab", False),
    ("knowledge-base-paper.png", "Paper", "a paper's card, claims, and concepts, each with its quote", False),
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
  <a class="brand" href="index.html"><span class="word">Acadus<span>.</span></span><span class="sub">plugin {version} docs</span></a>
  {nav}
  <div class="rail-foot"><a href="{sibling_url}">{sibling}</a><br><a href="{repo}">source on GitHub</a><br>Apache 2.0 licensed</div>
</nav>
<main>
  <article class="doc">
    <div class="eyebrow"><b>{label}</b><span>{source}</span></div>
    {body}
    {screens}
  </article>
  {pager}
</main>
</div>
</body>
</html>
"""


def page_for(path: str) -> str | None:
    for slug, src, _ in PAGES:
        if path == src or path == Path(src).name:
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
    if resolved.startswith("docs/images/") or resolved.startswith("images/"):
        return "images/" + resolved.rsplit("images/", 1)[1]
    slug = page_for(resolved)
    if slug:
        return f"{slug}.html" + (f"#{anchor}" if anchor else "")
    kind = "tree" if not Path(resolved).suffix else "blob"
    return f"{REPO}/{kind}/main/{resolved}" + (f"#{anchor}" if anchor else "")


def render(src: str) -> tuple[str, str]:
    text = (ROOT / src).read_text(encoding="utf-8")
    text = re.sub(r"<!-- header.*?<!-- /header -->\n*", "", text, flags=re.S)
    md = markdown.Markdown(extensions=["tables", "fenced_code", "toc"],
                           extension_configs={"toc": {"permalink": "#", "permalink_class": "anchor"}})
    # GitHub renders an escaped pipe inside a table's code span as a pipe;
    # python-markdown keeps the backslash.
    body = md.convert(text).replace("\\|", "|")
    body = re.sub(r'(href|src)="([^"]+)"', lambda m: f'{m.group(1)}="{rewrite_link(html.unescape(m.group(2)), src)}"', body)
    title = re.search(r"<h1[^>]*>(.*?)</h1>", body, re.S)
    return body, re.sub(r"<[^>]+>", "", title.group(1)).strip() if title else src


def screens_html() -> str:
    figs = "".join(
        f'<figure class="{"wide" if wide else ""}"><img src="images/{f}" alt="The {name} view">'
        f"<figcaption><b>{name}</b>{caption}</figcaption></figure>" for f, name, caption, wide in SCREENS)
    return f'<div class="screens">{figs}</div>'


def plugin_version() -> str:
    for line in (ROOT / "gradle.properties").read_text(encoding="utf-8").splitlines():
        key, _, value = line.partition("=")
        if key.strip() == "version":
            return value.strip()
    return "dev"


def build(out: Path) -> None:
    version = plugin_version()
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(ROOT / "site" / "fonts", out / "fonts")
    shutil.copy(ROOT / "site" / "site.css", out / "site.css")
    shutil.copytree(ROOT / "docs" / "images", out / "images")
    (out / ".nojekyll").write_text("")
    for i, (slug, src, label) in enumerate(PAGES):
        body, title = render(src)
        if slug == "index":
            # The README's one screenshot becomes the gallery, as on the acadus-kb site.
            body = re.sub(r"<p><img [^>]*overview\.png[^>]*></p>", screens_html(), body, count=1)
        nav = "\n  ".join(
            f'<a class="nav" href="{s}.html"{" aria-current=\"page\"" if s == slug else ""}>'
            f'<span class="n">{j + 1:02d}</span><span class="w">{html.escape(lab)}</span></a>'
            for j, (s, _, lab) in enumerate(PAGES))
        prev_, next_ = (PAGES[i - 1] if i else None), (PAGES[i + 1] if i + 1 < len(PAGES) else None)
        pager = '<nav class="pager">' + (
            f'<a href="{prev_[0]}.html"><span>previous</span>{html.escape(prev_[2])}</a>' if prev_ else "<span></span>") + (
            f'<a href="{next_[0]}.html" style="text-align:right"><span>next</span>{html.escape(next_[2])}</a>' if next_ else "") + "</nav>"
        (out / f"{slug}.html").write_text(TEMPLATE.format(
            title=html.escape("Acadus" if slug == "index" else f"{title}: Acadus"), body_class="home" if slug == "index" else "",
            version=version, nav=nav, repo=REPO, sibling=html.escape(SIBLING[0]), sibling_url=SIBLING[1],
            label=html.escape(label), source=html.escape(src), body=body, screens="", pager=pager), encoding="utf-8")
    print(f"built {len(PAGES)} pages into {out}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    ap.add_argument("--out", default=str(ROOT / "build" / "site"))
    build(Path(ap.parse_args().out))
