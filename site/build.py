#!/usr/bin/env python3
"""Builds acadus.io: the landing page and the documentation, in one pass.

    python3 site/build.py [--out site/_build] [--docs DIR] [--check]

Input
    site/index.html, site.css, site.js, docs.css, fonts/, favicon.svg   the landing page and the styles
    docs/guide/**/*.md     the human guide     -> /docs/<slug>.html
    docs/agents/**/*.md    the agent reference -> /docs/agents/<slug>.html (and a .md copy of each page)
    docs/images/**         copied to /docs/images/

Every page starts with YAML front matter:

    ---
    title: Install            required, shown in the sidebar and the page title
    order: 20                 required, a number; pages are sorted by it, then by file name
    description: One sentence for search results and llms.txt.   required
    section: Getting started  optional, groups pages in the sidebar
    ---

Links between pages are written as relative .md links and become .html links. Links to other files
in the repository (../../kb/src/...) become GitHub links. https://acadus.io/... links and root
links (/docs/...) are checked like any other internal link.

Besides the pages, the build writes llms.txt, llms-full.txt, CNAME, 404.html, robots.txt,
sitemap.xml and .nojekyll. With --check, a broken internal link, a missing image or anchor, or a
page with bad front matter makes the exit code 1. Without it these are printed as warnings.

--docs DIR reads the pages from DIR (which holds guide/, agents/ and images/) instead of
docs/, so the generator can be tried on throwaway pages.

Needs the `markdown` package; uses `pyyaml` for front matter when it is installed."""
from __future__ import annotations

import argparse
import html
import json
import posixpath
import re
import shutil
import struct
import subprocess
import sys
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import Path

import markdown

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
DOMAIN = "https://acadus.io"
REPO = "https://github.com/RebelOfDeath/acadus"
BRANCH = "main"

TAGLINE = "From papers you read to the paper you write"
SOCIAL_IMAGE = f"{DOMAIN}/og.png"  # 1200x630, made by site/og.html
# Crawlers named in robots.txt so that a site-wide rule elsewhere cannot shut them out by accident.
CRAWLERS = ["Googlebot", "Bingbot", "Google-Extended", "GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot",
            "Claude-User", "Claude-SearchBot", "PerplexityBot", "Perplexity-User", "Applebot-Extended", "CCBot"]
SUMMARY = (
    "Acadus keeps the research loop in one place: the papers you read, the ideas they shape, the code "
    "and runs that test them, and the manuscript that reports them. Every number in the paper links back "
    "to the run that produced it. It ships as a Claude Code plugin, a VS Code extension, a plugin "
    "for JetBrains IDEs and a command line, on top of two Python tools, acadus-kb (literature knowledge base) and "
    "acadus-exp (experiment runner). It is open source under Apache-2.0."
)

# The guide pages other places link to (see the brief). Checked only for the default docs folder.
REQUIRED_GUIDE = ["index", "install", "quickstart", "concepts", "manuscript", "experiments", "literature",
                  "ideas", "ai-agents", "overleaf", "settings", "troubleshooting"]
REQUIRED_AGENTS = ["index"]

KINDS = {
    "guide": {"label": "Guide", "prefix": "docs/", "home": "docs/index.html"},
    "agents": {"label": "Agent reference", "prefix": "docs/agents/", "home": "docs/agents/index.html"},
}


# Pages ---------------------------------------------------------------------------------------------

@dataclass
class Page:
    kind: str                # "guide" or "agents"
    src: str                 # repository path, for example docs/guide/install.md
    file: Path
    rel: str                 # path inside the collection without extension, for example install
    title: str
    order: float
    description: str
    section: str | None
    body: str                # Markdown without front matter
    html: str = ""
    toc: list[tuple[str, str]] = field(default_factory=list)
    modified: str = ""       # YYYY-MM-DD of the last commit that touched the source, or the file's date

    @property
    def url(self) -> str:
        return f"{KINDS[self.kind]['prefix']}{self.rel}.html"

    @property
    def md_url(self) -> str:
        return f"{KINDS[self.kind]['prefix']}{self.rel}.md"

    @property
    def public(self) -> str:
        """The address people should use: a folder's index page is the folder."""
        return DOMAIN + "/" + (self.url[: -len("index.html")] if self.url.endswith("/index.html") else self.url)



# On a narrow screen the documentation menu is a panel that slides in from the left. Without JavaScript the
# page keeps the menu above the text.
MENU_JS = (
    "(()=>{const d=document.documentElement,b=document.querySelector('.menu'),n=document.getElementById('rail');"
    "if(!b||!n)return;d.classList.add('js');"
    "const set=o=>{d.classList.toggle('menu-open',o);b.setAttribute('aria-expanded',String(o));"
    "b.textContent=o?'Close':'Menu';if(o){const c=n.querySelector('[aria-current=page]');"
    "if(c)c.scrollIntoView({block:'center'});(c||n.querySelector('a')).focus({preventScroll:true});}};"
    "b.addEventListener('click',()=>set(!d.classList.contains('menu-open')));"
    "document.querySelector('.scrim').addEventListener('click',()=>set(false));"
    "addEventListener('keydown',e=>{if(e.key==='Escape'&&d.classList.contains('menu-open')){set(false);b.focus();}});"
    "matchMedia('(min-width: 861px)').addEventListener('change',e=>{if(e.matches)set(false);});})();"
)

def parse_front_matter(text: str) -> tuple[dict, str]:
    m = re.match(r"\A---[ \t]*\n(.*?)\n---[ \t]*(?:\n|\Z)", text, re.S)
    if not m:
        raise ValueError("no front matter (the file must start with a --- block)")
    raw, body = m.group(1), text[m.end():]
    try:
        import yaml
        data = yaml.safe_load(raw)
    except ImportError:
        data = {}
        for line in raw.splitlines():
            if ":" in line and not line.startswith((" ", "#")):
                k, _, v = line.partition(":")
                v = v.strip()
                if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
                    v = v[1:-1]
                data[k.strip()] = v
    if not isinstance(data, dict):
        raise ValueError("front matter is not a mapping")
    return data, body


def load_pages(docs: Path, problems: list[str]) -> list[Page]:
    pages: list[Page] = []
    for kind in KINDS:
        base = docs / kind
        if not base.is_dir():
            continue
        for f in sorted(base.rglob("*.md")):
            rel_path = f.relative_to(base)
            if any(part.startswith("_") for part in rel_path.parts):
                continue
            src = f"docs/{kind}/{rel_path.as_posix()}"
            try:
                meta, body = parse_front_matter(f.read_text(encoding="utf-8"))
                title, desc = meta.get("title"), meta.get("description")
                order = meta.get("order")
                if not isinstance(title, str) or not title.strip():
                    raise ValueError("`title` is missing")
                if not isinstance(desc, str) or not desc.strip():
                    raise ValueError("`description` is missing")
                if isinstance(order, bool) or not isinstance(order, (int, float)):
                    raise ValueError("`order` must be a number")
                section = meta.get("section")
                if section is not None and not isinstance(section, str):
                    raise ValueError("`section` must be text")
            except ValueError as e:
                problems.append(f"{src}: {e}")
                continue
            pages.append(Page(kind, src, f, rel_path.with_suffix("").as_posix(), title.strip(), order,
                              " ".join(desc.split()), section.strip() if section else None, body))
    seen: dict[str, str] = {}
    for p in pages:
        if p.url in seen:
            problems.append(f"{p.src}: same page address as {seen[p.url]}")
        seen[p.url] = p.src
    return pages


def last_modified(files: list[Path]) -> dict[Path, str]:
    """The date of the last commit that touched each file, from one git call; the file's own date if git
    does not know it."""
    dates: dict[Path, str] = {}
    try:
        log = subprocess.run(["git", "log", "--format=@%cs", "--name-only", "--", *[str(f) for f in files]],
                             cwd=ROOT, capture_output=True, text=True, timeout=60, check=True).stdout
        top = Path(subprocess.run(["git", "rev-parse", "--show-toplevel"], cwd=ROOT, capture_output=True,
                                  text=True, timeout=10, check=True).stdout.strip())
        date = ""
        for line in log.splitlines():
            if line.startswith("@"):
                date = line[1:]
            elif line.strip():
                dates.setdefault((top / line.strip()).resolve(), date)
    except (OSError, subprocess.SubprocessError):
        pass
    import datetime
    out = {}
    for f in files:
        out[f] = dates.get(f.resolve()) or datetime.date.fromtimestamp(f.stat().st_mtime).isoformat()
    return out


def pages_of(pages: list[Page], kind: str) -> list[Page]:
    return sorted((p for p in pages if p.kind == kind), key=lambda p: (p.order, p.rel))


# Links ---------------------------------------------------------------------------------------------

SCHEME = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.-]*:")


class Linker:
    """Resolves a link found in a page to where it ends up on the site."""

    def __init__(self, pages: list[Page], docs: Path):
        self.docs = docs
        self.by_src = {p.src: p for p in pages}
        # Files next to the pages (images and downloads) are copied; src path -> output path.
        self.assets: dict[str, str] = {}
        if docs.is_dir():
            for f in sorted(docs.rglob("*")):
                if not f.is_file() or f.suffix == ".md" or any(x.startswith((".", "_")) for x in f.relative_to(docs).parts):
                    continue
                rel = f.relative_to(docs).as_posix()
                first = rel.split("/", 1)[0]
                if first == "guide":
                    out = "docs/" + rel.split("/", 1)[1]
                elif first == "agents":
                    out = "docs/" + rel
                elif first == "images":
                    out = "docs/" + rel
                else:
                    continue
                self.assets[f"docs/{rel}"] = out

    def repo_path(self, path: str) -> Path:
        if path == "docs" or path.startswith("docs/"):
            return self.docs / path[len("docs/"):]
        return ROOT / path

    def resolve(self, target: str, src: str) -> tuple[str, str]:
        """Returns (kind, value). kind is keep, page, asset, site, repo or broken."""
        if not target or target.startswith("#") or (SCHEME.match(target) and not target.startswith(DOMAIN)):
            return "keep", target
        if target.startswith("//"):
            return "keep", target
        path, hash_, anchor = target.partition("#")
        frag = "#" + anchor if hash_ else ""
        path = path.split("?", 1)[0]
        if target.startswith(DOMAIN):
            path = path[len(DOMAIN):] or "/"
        if path.startswith("/"):
            site = path.lstrip("/")
            if site == "" or site.endswith("/"):
                site += "index.html"
            return "site", site + frag
        joined = posixpath.normpath(posixpath.join(posixpath.dirname(src), path))
        if joined.startswith(".."):
            return "broken", f"{target} leaves the repository"
        page = self.by_src.get(joined)
        if page:
            return "page", page.url + frag
        if joined in self.assets:
            return "asset", self.assets[joined] + frag
        on_disk = self.repo_path(joined)
        if on_disk.exists():
            kind = "tree" if on_disk.is_dir() else "blob"
            return "repo", f"{REPO}/{kind}/{BRANCH}/{joined}{frag}"
        return "broken", f"{target} does not exist ({joined})"

    # HTML output: links between site files are relative, so the pages also work from a folder.
    def to_href(self, target: str, src: str, from_out: str, problems: list[str]) -> str:
        kind, value = self.resolve(target, src)
        if kind == "keep":
            return target
        if kind == "broken":
            problems.append(f"{src}: broken link {value}")
            return "#"
        if kind == "repo":
            return value
        return relative_href(from_out, value)

    # Markdown output (the .md copies and llms-full.txt): every link is absolute.
    def to_absolute(self, target: str, src: str, problems: list[str]) -> str:
        kind, value = self.resolve(target, src)
        if kind == "repo":
            return value
        if kind in ("keep", "broken"):
            return target
        return f"{DOMAIN}/{value.replace('index.html', '')}"


def relative_href(from_out: str, to: str) -> str:
    path, hash_, anchor = to.partition("#")
    frag = "#" + anchor if hash_ else ""
    if path == from_out:
        return frag or posixpath.basename(path)
    rel = posixpath.relpath(path, posixpath.dirname(from_out) or ".")
    return rel + frag


ATTR = re.compile(r'\b(href|src)="([^"]*)"')
MD_LINK = re.compile(r'(!?\[[^\]\n]*\]\()(<?)([^)\s>]+)(>?)((?:\s+"[^"]*")?\))')
MD_REF = re.compile(r"^(\s{0,3}\[[^\]\n]+\]:\s*)(\S+)", re.M)


def rewrite_html_links(body: str, linker: Linker, src: str, from_out: str, problems: list[str]) -> str:
    def sub(m: re.Match) -> str:
        new = linker.to_href(html.unescape(m.group(2)), src, from_out, problems)
        return f'{m.group(1)}="{html.escape(new, quote=True)}"'
    return ATTR.sub(sub, body)


def absolutize_markdown(text: str, linker: Linker, src: str, problems: list[str]) -> str:
    out, fenced = [], False
    for line in text.split("\n"):
        if re.match(r"\s*(```|~~~)", line):
            fenced = not fenced
            out.append(line)
            continue
        if fenced:
            out.append(line)
            continue
        line = MD_LINK.sub(lambda m: m.group(1) + m.group(2) + linker.to_absolute(m.group(3), src, problems) + m.group(4) + m.group(5), line)
        line = MD_REF.sub(lambda m: m.group(1) + linker.to_absolute(m.group(2), src, problems), line)
        line = ATTR.sub(lambda m: f'{m.group(1)}="{linker.to_absolute(html.unescape(m.group(2)), src, problems)}"', line)
        out.append(line)
    return "\n".join(out)


# Rendering -----------------------------------------------------------------------------------------

FENCED = re.compile(r"^( *)(```+|~~~+).*?^\1\2[`~]* *$", re.S | re.M)
CODE_SPAN = re.compile(r"(?<!`)(`+)(?!`)(.*?)(?<!`)\1(?!`)", re.S)
RAW_TAG = re.compile(r"</?([A-Za-z][\w-]*)(@\w+|\s[^<>]*)?/?>")
# HTML a page may use. Anything else in angle brackets is a placeholder that a browser would hide, or worse:
# `<s>` outside code strikes out the rest of the page.
HTML_TAGS = {"br", "details", "div", "img", "kbd", "p", "picture", "source", "sub", "summary", "sup"}
LIST_ITEM = re.compile(r"([-*+]|1[.)]) +\S")


def stray_tags(body: str) -> list[tuple[int, str]]:
    """The line and text of every tag outside code that is not HTML a page may use."""
    def blank(m: re.Match) -> str:
        return re.sub(r"[^\n]", " ", m.group(0))
    text = CODE_SPAN.sub(blank, FENCED.sub(blank, body))
    return [(text.count("\n", 0, m.start()) + 1, m.group(0)) for m in RAW_TAG.finditer(text)
            if m.group(1).lower() not in HTML_TAGS
            and not (m.group(1).lower() == "a" and (m.group(2) or m.group(0).startswith("</")))]


def separate_lists(body: str) -> str:
    """Puts a blank line between a paragraph and the list under it, which GitHub does not need and python-markdown does."""
    code = {n for m in FENCED.finditer(body)
            for n in range(body.count("\n", 0, m.start()), body.count("\n", 0, m.end()) + 1)}
    out: list[str] = []
    in_list = False
    for n, line in enumerate(body.split("\n")):
        if n not in code:
            item = bool(LIST_ITEM.match(line))
            if item and not in_list and out and out[-1].strip() and n - 1 not in code:
                out.append("")
            if item:
                in_list = True
            elif not line.strip():
                in_list = False
        out.append(line)
    return "\n".join(out)


def render(page: Page, linker: Linker, problems: list[str]) -> None:
    body = page.body.lstrip("\n")
    if not re.match(r"#\s+\S", body):
        body = f"# {page.title}\n\n{body}"
    problems += [f"{page.src}: {tag} (line {line} of the text) is not in code, so a browser reads it as HTML"
                 for line, tag in stray_tags(body)]
    body = separate_lists(body)
    md = markdown.Markdown(
        extensions=["tables", "fenced_code", "toc", "attr_list", "md_in_html", "sane_lists", "def_list"],
        extension_configs={"toc": {"permalink": "#", "permalink_class": "anchor", "permalink_title": "Link to this section"}},
    )
    # GitHub shows an escaped pipe inside a table's code span as a pipe; python-markdown keeps the backslash.
    out = md.convert(body).replace("\\|", "|")
    out = wrap_tables(out)
    out = name_anchors(out)
    out = size_images(out, page, linker)
    page.html = rewrite_html_links(out, linker, page.src, page.url, problems)

    def walk(tokens):
        for t in tokens:
            if t["level"] == 2:
                yield t["id"], re.sub(r"<[^>]+>", "", html.unescape(t["name"]))
            yield from walk(t.get("children", []))
    page.toc = list(walk(md.toc_tokens))


def wrap_tables(body: str) -> str:
    """A wide table scrolls sideways inside a box that takes the focus, so the keyboard can scroll it too.
    The box is named after the table's header cells, and numbered when two tables share them."""
    seen: dict[str, int] = {}
    def sub(m: re.Match) -> str:
        heads = [re.sub(r"<[^>]+>", "", html.unescape(h)).strip() for h in re.findall(r"<th[^>]*>(.*?)</th>", m.group(0), re.S)]
        label = "Table: " + ", ".join(h for h in heads if h) if heads else "Table"
        seen[label] = seen.get(label, 0) + 1
        if seen[label] > 1:
            label += f" ({seen[label]})"
        return f'<div class="table" role="region" tabindex="0" aria-label="{esc(label)}">{m.group(0)}</div>'
    return re.sub(r"<table>.*?</table>", sub, body, flags=re.S)


def name_anchors(body: str) -> str:
    """The # after each heading is a link; screen readers hear which section it links to."""
    def sub(m: re.Match) -> str:
        title = re.sub(r"<[^>]+>", "", html.unescape(m.group(2))).strip()
        return f'{m.group(1)}{m.group(2)}<a class="anchor" href="{m.group(3)}" aria-label="Link to the section {esc(title)}">#</a>'
    return re.sub(r'(<h[1-6][^>]*>)(.*?)<a class="anchor" href="([^"]*)" title="Link to this section">#</a>', sub, body, flags=re.S)


def png_size(path: Path) -> tuple[int, int] | None:
    try:
        with path.open("rb") as f:
            head_ = f.read(24)
    except OSError:
        return None
    if head_[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    return struct.unpack(">II", head_[16:24])


def size_images(body: str, page: Page, linker: Linker) -> str:
    """Gives each PNG its width and height, so the page does not move when it loads, and loads it lazily."""
    def sub(m: re.Match) -> str:
        tag = m.group(0)
        src = re.search(r'src="([^"]*)"', tag)
        if not src or "width=" in tag:
            return tag
        kind, value = linker.resolve(html.unescape(src.group(1)), page.src)
        size = None
        if kind == "asset":
            src_path = next((k for k, v in linker.assets.items() if v == value.split("#")[0]), None)
            if src_path:
                size = png_size(linker.repo_path(src_path))
        attrs = ' loading="lazy" decoding="async"'
        if size:
            attrs = f' width="{size[0]}" height="{size[1]}"' + attrs
        return re.sub(r"\s*/?>$", attrs + ">", tag)
    return re.sub(r"<img\b[^>]*>", sub, body)


def esc(s: str) -> str:
    return html.escape(s, quote=True)


def sidebar(pages: list[Page], current: Page) -> str:
    ordered = pages_of(pages, current.kind)
    groups: dict[str | None, list[Page]] = {}
    for p in ordered:
        groups.setdefault(p.section, []).append(p)
    first = next(iter(groups), None)
    parts, n = [], 0
    for section, members in groups.items():
        if section is not None:
            parts.append(f'<p class="group">{esc(section)}</p>')
        elif first is not None:
            parts.append('<p class="group">More</p>')
        for p in members:
            n += 1
            cur = ' aria-current="page"' if p is current else ""
            parts.append(f'<a class="nav" href="{relative_href(current.url, p.url)}"{cur}>'
                         f'<span class="n">{n:02d}</span><span class="w">{esc(p.title)}</span></a>')
    return "\n  ".join(parts)


def head(title: str, description: str, canonical: str, from_out: str, extra: str = "") -> str:
    r = lambda target: relative_href(from_out, target)
    return f"""<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(description)}">
<link rel="canonical" href="{esc(canonical)}">
<link rel="icon" href="{r('favicon.svg')}" type="image/svg+xml">
<meta property="og:type" content="article">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(description)}">
<meta property="og:url" content="{esc(canonical)}">
<meta property="og:site_name" content="Acadus">
<meta property="og:image" content="{SOCIAL_IMAGE}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{esc(title)}">
<meta name="twitter:description" content="{esc(description)}">
<meta name="twitter:image" content="{SOCIAL_IMAGE}">
<link rel="preload" href="{r('fonts/archivo.woff2')}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="{r('fonts/fonts.css')}">
<link rel="stylesheet" href="{r('docs.css')}">{extra}"""


def article_ld(page: Page, title: str) -> str:
    """schema.org TechArticle for a documentation page."""
    data = {
        "@context": "https://schema.org", "@type": "TechArticle",
        "headline": page.title, "name": title, "description": page.description, "url": page.public,
        "inLanguage": "en", "image": SOCIAL_IMAGE,
        "isPartOf": {"@type": "WebSite", "name": "Acadus", "url": f"{DOMAIN}/"},
        "about": {"@type": "SoftwareApplication", "name": "Acadus", "url": f"{DOMAIN}/"},
        "author": {"@type": "Person", "name": "Roham Koohestani"},
        "publisher": {"@type": "Organization", "name": "Acadus", "url": f"{DOMAIN}/"},
        "license": "https://www.apache.org/licenses/LICENSE-2.0",
        "encodingFormat": "text/html",
    }
    if page.modified:
        data["dateModified"] = page.modified
    if page.section:
        data["articleSection"] = page.section
    return json.dumps(data, ensure_ascii=False).replace("</", "<\\/")


def page_html(page: Page, pages: list[Page]) -> str:
    kind = KINDS[page.kind]
    r = lambda target: relative_href(page.url, target)
    siblings = pages_of(pages, page.kind)
    i = siblings.index(page)
    prev_, next_ = (siblings[i - 1] if i else None), (siblings[i + 1] if i + 1 < len(siblings) else None)
    pager = '<nav class="pager" aria-label="Pages">' + (
        f'<a href="{r(prev_.url)}"><span>Previous</span>{esc(prev_.title)}</a>' if prev_ else "<span></span>") + (
        f'<a href="{r(next_.url)}"><span>Next</span>{esc(next_.title)}</a>' if next_ else "") + "</nav>"
    toc = ""
    if len(page.toc) >= 3:
        links = "".join(f'<a href="#{esc(i_)}">{esc(t)}</a>' for i_, t in page.toc)
        toc = f'<aside class="toc" aria-label="On this page"><p>On this page</p>{links}</aside>'
    kinds = "".join(
        f'<a href="{r(KINDS[k]["home"])}"{" aria-current=\"true\"" if k == page.kind else ""}>{KINDS[k]["label"]}</a>' for k in KINDS)
    eyebrow = [f"<b>{kind['label']}</b>"]
    eyebrow.append(f'<a href="{r(page.md_url)}" type="text/markdown">Markdown</a>')
    if page.kind == "agents":
        eyebrow.append(f'<a href="{r("llms-full.txt")}">llms-full.txt</a>')
    eyebrow.append(f'<a href="{REPO}/blob/{BRANCH}/{page.src}">Source on GitHub</a>')
    foot = [f'<a href="{r("index.html")}">acadus.io</a>', f'<a href="{REPO}">Source on GitHub</a>']
    if page.kind == "agents":
        foot.append(f'<a href="{r("llms.txt")}">llms.txt</a>')
    foot.append("Apache-2.0")
    title = f"{page.title} | Acadus {kind['label'].lower()}" if page.rel != "index" else f"Acadus {kind['label'].lower()}"
    return f"""<!doctype html>
<html lang="en">
<head>
{head(title, page.description, page.public, page.url,
       f'\n<link rel="alternate" type="text/markdown" href="{r(page.md_url)}" title="{esc(page.title)} as Markdown">'
       f'\n<script type="application/ld+json">{article_ld(page, title)}</script>')}
</head>
<body class="kind-{page.kind}">
<header class="docbar">
  <a class="brand-sm" href="{r('index.html')}">Acadus<span>.</span></a>
  <button class="menu" type="button" aria-controls="rail" aria-expanded="false">Menu</button>
</header>
<div class="page">
<nav class="rail" id="rail" aria-label="Documentation">
  <a class="brand" href="{r('index.html')}"><span class="word">Acadus<span>.</span></span></a>
  <div class="kinds">{kinds}</div>
  {sidebar(pages, page)}
  <div class="rail-foot">{"<br>".join(foot)}</div>
</nav>
<main>
  <article class="doc">
    <div class="eyebrow">{"".join(eyebrow)}</div>
    {page.html}
  </article>
  {toc}
  {pager}
</main>
</div>
<div class="scrim"></div>
<script>{MENU_JS}</script>
</body>
</html>
"""


def not_found_html() -> str:
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found | Acadus</title>
<meta name="robots" content="noindex">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/fonts/fonts.css">
<link rel="stylesheet" href="/docs.css">
</head>
<body>
<main class="lost">
  <h1>404<span>.</span></h1>
  <p>This page does not exist, or it moved. The guide and the agent reference are the best places to look.</p>
  <nav>
    <a href="/">Home</a>
    <a href="/docs/">Guide</a>
    <a href="/docs/agents/">Agent reference</a>
    <a href="{REPO}">GitHub</a>
  </nav>
</main>
</body>
</html>
"""


# Machine-readable files ----------------------------------------------------------------------------

def llms_txt(pages: list[Page]) -> str:
    lines = ["# Acadus", "", f"> {SUMMARY}", "",
             "Acadus is a monorepo: a Claude Code plugin marketplace, a VS Code extension, a plugin for JetBrains IDEs, "
             "a headless CLI (`acadus`), and the Python packages acadus-kb and acadus-exp. The agent reference "
             "below is the detailed documentation; the guide under Optional is the short version for people. "
             "Every page is also published as Markdown at the same address with the extension .md, and "
             "llms-full.txt holds every agent reference page in one file.", ""]
    agents = pages_of(pages, "agents")
    groups: dict[str, list[Page]] = {}
    for p in agents:
        groups.setdefault(p.section or "Agent reference", []).append(p)
    for section, members in groups.items():
        lines += [f"## {section}", ""]
        lines += [f"- [{p.title}]({DOMAIN}/{p.md_url}): {p.description}" for p in members]
        lines.append("")
    lines += ["## Optional", ""]
    lines += [f"- [Guide: {p.title}]({DOMAIN}/{p.md_url}): {p.description}" for p in pages_of(pages, "guide")]
    lines += [f"- [Full agent reference in one file]({DOMAIN}/llms-full.txt): every agent page as Markdown",
              f"- [Source code]({REPO}): the repository, Apache-2.0", ""]
    return "\n".join(lines)


def llms_full(pages: list[Page], linker: Linker, problems: list[str]) -> str:
    chunks = [f"# Acadus: agent reference\n\n> {SUMMARY}\n\nSource: {DOMAIN}/docs/agents/\n"]
    for p in pages_of(pages, "agents"):
        chunks.append(markdown_copy(p, linker, problems, with_header=True))
    return "\n\n---\n\n".join(chunks).rstrip() + "\n"


def markdown_copy(p: Page, linker: Linker, problems: list[str], with_header: bool = False) -> str:
    body = absolutize_markdown(p.body.strip("\n"), linker, p.src, problems)
    body = re.sub(r"\A#\s+.*\n+", "", body, count=1)  # the header below carries the title
    head_ = f"# {p.title}\n\nURL: {p.public}\n\n> {p.description}\n\n" if with_header else f"# {p.title}\n\n"
    return head_ + body.strip("\n") + "\n"


def sitemap(pages: list[Page], home_modified: str) -> str:
    urls = [(f"{DOMAIN}/", home_modified)] + [(p.public, p.modified) for p in sorted(pages, key=lambda p: p.public)]
    rows = "\n".join(f"  <url><loc>{esc(u)}</loc><lastmod>{d}</lastmod></url>" for u, d in urls)
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{rows}\n</urlset>\n'


def robots() -> str:
    named = "".join(f"User-agent: {c}\n" for c in CRAWLERS)
    return f"# Every crawler, search engines and AI agents alike, may read the whole site.\n{named}User-agent: *\nAllow: /\n\nSitemap: {DOMAIN}/sitemap.xml\n"


def version() -> str:
    m = re.search(r'^version\s*=\s*"([^"]+)"', (ROOT / "kb" / "pyproject.toml").read_text(encoding="utf-8"), re.M)
    return m.group(1) if m else ""


def landing() -> str:
    """The landing page as written, with the release version in its structured data."""
    text = (SITE / "index.html").read_text(encoding="utf-8")
    v = version()
    if v:
        text = re.sub(r'("softwareVersion":\s*")[^"]*(")', lambda m: m.group(1) + v + m.group(2), text)
    return text


# Check ---------------------------------------------------------------------------------------------

class PageScan(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.ids: set[str] = set()
        self.links: list[tuple[str, str]] = []  # (attribute, value)

    def handle_starttag(self, tag, attrs):
        for k, v in attrs:
            if v is None:
                continue
            if k == "id" or (k == "name" and tag == "a"):
                self.ids.add(v)
            if k in ("href", "src") and tag != "base":
                self.links.append((k, v))


def check_output(out: Path) -> list[str]:
    problems: list[str] = []
    scans: dict[Path, PageScan] = {}
    for f in sorted(out.rglob("*.html")):
        s = PageScan()
        s.feed(f.read_text(encoding="utf-8"))
        scans[f] = s
    for f, s in scans.items():
        where = f.relative_to(out).as_posix()
        for attr, value in s.links:
            if value.startswith("//") or (SCHEME.match(value) and not value.startswith(DOMAIN)):
                continue
            path, hash_, anchor = value.partition("#")
            path = path.split("?", 1)[0]
            if path.startswith(DOMAIN):
                path = path[len(DOMAIN):] or "/"
            if not path:
                target = f
            elif path.startswith("/"):
                target = out / path.lstrip("/")
            else:
                target = (f.parent / path)
            try:
                target = target.resolve()
                target.relative_to(out.resolve())
            except ValueError:
                problems.append(f"{where}: {attr} {value} leaves the site")
                continue
            if target.is_dir():
                target = target / "index.html"
            if not target.is_file():
                problems.append(f"{where}: {attr} {value} does not exist")
                continue
            if anchor and target.suffix == ".html":
                tscan = next((s2 for p2, s2 in scans.items() if p2.resolve() == target), None)
                if tscan is not None and anchor not in tscan.ids:
                    problems.append(f"{where}: {attr} {value} has no anchor #{anchor}")
    return problems


# Build ---------------------------------------------------------------------------------------------

def build(out: Path, docs: Path, check: bool, default_docs: bool) -> int:
    problems: list[str] = []
    for guarded in (ROOT, docs, SITE):
        if out.resolve() == guarded.resolve() or out.resolve() in guarded.resolve().parents:
            sys.exit(f"refusing to write the site into {out}")
    pages = load_pages(docs, problems)
    if default_docs:
        have = {(p.kind, p.rel) for p in pages}
        problems += [f"docs/guide/{s}.md is missing (other places link to it)" for s in REQUIRED_GUIDE if ("guide", s) not in have]
        problems += [f"docs/agents/{s}.md is missing" for s in REQUIRED_AGENTS if ("agents", s) not in have]
    linker = Linker(pages, docs)
    dates = last_modified([p.file for p in pages] + [SITE / "index.html"])
    for p in pages:
        p.modified = dates[p.file]
        render(p, linker, problems)

    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    shutil.copytree(SITE / "fonts", out / "fonts")
    for name in ("site.css", "site.js", "docs.css", "favicon.svg", "og.png"):
        shutil.copy(SITE / name, out / name)
    (out / "index.html").write_text(landing(), encoding="utf-8")
    for p in pages:
        dest = out / p.url
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(page_html(p, pages), encoding="utf-8")
        (out / p.md_url).write_text(markdown_copy(p, linker, problems), encoding="utf-8")
    for src, dest in linker.assets.items():
        target = out / dest
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(linker.repo_path(src), target)
    (out / "llms.txt").write_text(llms_txt(pages), encoding="utf-8")
    (out / "llms-full.txt").write_text(llms_full(pages, linker, problems), encoding="utf-8")
    (out / "404.html").write_text(not_found_html(), encoding="utf-8")
    (out / "CNAME").write_text("acadus.io\n", encoding="utf-8")
    (out / "robots.txt").write_text(robots(), encoding="utf-8")
    (out / "sitemap.xml").write_text(sitemap(pages, dates[SITE / "index.html"]), encoding="utf-8")
    (out / ".nojekyll").write_text("")

    problems += check_output(out)
    seen: set[str] = set()
    problems = [p for p in problems if not (p in seen or seen.add(p))]
    n_guide, n_agents = len(pages_of(pages, "guide")), len(pages_of(pages, "agents"))
    print(f"built the landing page, {n_guide} guide pages and {n_agents} agent pages into {out}")
    for p in problems:
        print(("error: " if check else "warning: ") + p, file=sys.stderr)
    if problems and check:
        print(f"{len(problems)} problem(s)", file=sys.stderr)
        return 1
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    ap.add_argument("--out", default=str(SITE / "_build"), help="where to write the site (default site/_build)")
    ap.add_argument("--docs", help="a folder with guide/, agents/ and images/ to use instead of docs/")
    ap.add_argument("--check", action="store_true", help="exit 1 on broken links, missing images or anchors, placeholders outside code, bad front matter")
    args = ap.parse_args()
    docs = Path(args.docs).resolve() if args.docs else ROOT / "docs"
    return build(Path(args.out).resolve(), docs, args.check, default_docs=args.docs is None)


if __name__ == "__main__":
    sys.exit(main())
