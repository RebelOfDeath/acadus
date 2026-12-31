"""The server's own pages: the knowledge base switcher at `/`, with the
tokens and admin pages that `assets/server/server.js` draws under it
(`/#/tokens`, `/#/admin/...`). They use the web UI's stylesheet, so the
server looks like the KBs it hosts.

The switcher is rendered here as HTML, so it works before the script loads;
the script redraws it with the rest."""
from __future__ import annotations

import html

ADMIN_NAV = (("admin/users", "Users"), ("admin/groups", "Groups"), ("admin/kbs", "Hosted KBs"),
             ("admin/grants", "Grants"), ("admin/audit", "Audit log"))


def _e(text) -> str:
    return html.escape(str(text if text is not None else ""), quote=True)


def rail(ident, current: str = "") -> str:
    nav = [("", "Knowledge bases"), ("tokens", "My tokens"), ("ledger", "Ledger")] + (list(ADMIN_NAV) if ident.admin else [])
    items = "".join(
        f'<a class="nav" href="/#/{p}"{" aria-current=\"page\"" if p == current else ""}>'
        f'<span class="n">{i + 1:02d}</span><span class="w">{_e(w)}</span></a>' for i, (p, w) in enumerate(nav))
    out = ""
    if ident.via == "session":
        out = (f'<form method="post" action="/auth/logout"><input type="hidden" name="csrf" value="{_e(ident.csrf)}">'
               '<button>sign out</button></form>')
    return (f'<a class="brand" href="/"><span class="word">Acadus<span>.</span></span><span class="kbname">org server</span></a>'
            f'<div class="navs">{items}</div>'
            f'<div class="rail-foot"><div>Signed in as</div><div class="ok">{_e(ident.email)}</div>'
            f'<div>{"server admin" if ident.admin else "member"}</div>{out}</div>')


def kb_rows(kbs: list[dict]) -> str:
    if not kbs:
        return '<p class="empty" style="padding:20px 0">No knowledge base is shared with you yet. Ask an admin for a grant.</p>'
    rows = []
    for k in kbs:
        role = k.get("role") or ""
        rows.append(
            f'<a class="kbrow" href="/kb/{_e(k["slug"])}/">'
            f'<span class="tag {"fill" if k["kind"] == "shared" else "ghost"}">{_e(k["kind"])}</span>'
            f'<span><span class="t">{_e(k["name"])}</span><span class="loc">/kb/{_e(k["slug"])}/</span></span>'
            f'<span class="tag {"signal" if role in ("owner", "maintainer") else "ghost"}">{_e(role)}</span>'
            f'<span class="link-arrow">open</span></a>')
    return f'<div class="kblist">{"".join(rows)}</div>'


def switcher(ident, kbs: list[dict]) -> str:
    shared = sum(1 for k in kbs if k["kind"] == "shared")
    return (f'<div class="eyebrow"><b>Org server</b><span>{_e(ident.email)}</span>'
            f'<span>{len(kbs)} knowledge base{"s" if len(kbs) != 1 else ""}, {shared} shared</span></div>'
            '<h1 class="title">Knowledge bases</h1>'
            '<p class="lede">The knowledge bases you can open, with your role on each. Your reading status and notes in '
            'a shared one are yours alone.</p>'
            f'<section class="section">{kb_rows(kbs)}</section>')


def landing_page(ident, kbs: list[dict]) -> str:
    return ('<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n'
            '  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n  <title>acadus-kb</title>\n'
            '  <meta name="theme-color" content="#f2efe7">\n'
            '  <meta name="mobile-web-app-capable" content="yes">\n'
            '  <meta name="apple-mobile-web-app-capable" content="yes">\n'
            '  <meta name="apple-mobile-web-app-title" content="Acadus">\n'
            '  <link rel="manifest" href="/assets/manifest.webmanifest">\n'
            '  <link rel="icon" type="image/png" href="/assets/icon-192.png">\n'
            '  <link rel="apple-touch-icon" href="/assets/icon-180.png">\n'
            '  <link rel="stylesheet" href="/assets/fonts.css">\n  <link rel="stylesheet" href="/assets/app.css">\n'
            '  <link rel="stylesheet" href="/assets/phone.css" media="(max-width: 820px)">\n</head>\n'
            f'<body class="server">\n  <nav class="rail" id="rail">{rail(ident)}</nav>\n'
            f'  <main id="main" tabindex="-1"><div class="page">{switcher(ident, kbs)}</div></main>\n'
            '  <div id="overlay"></div>\n  <div id="toast" role="status" aria-live="polite"></div>\n'
            '  <script src="/assets/phone.js"></script>\n  <script src="/assets/server.js"></script>\n</body>\n</html>\n')
