"""The phone layout of the web UI: its files are served, the page can be put on a home screen, and the bars and the menu
hold every entry the desktop rail has. The layout itself is drawn by phone.js and phone.css."""
from __future__ import annotations

import json
import re
import shutil
import struct
import subprocess
from pathlib import Path

import pytest

from acadus_kb import web

ASSETS = web._web_dir()


def text(name: str) -> str:
    return ASSETS.joinpath(name).read_text(encoding="utf-8")


def test_the_page_loads_the_phone_layout_only_in_narrow_windows():
    page = text("index.html")
    assert '<link rel="stylesheet" href="phone.css" media="(max-width: 820px)">' in page
    assert page.index('src="phone.js"') < page.index('src="app.js"')
    assert "(max-width: 820px)" in text("phone.js")
    assert ".ph, .phone-only { display: none; }" in text("app.css")


def test_the_manifest_and_its_icons():
    manifest = json.loads(text("manifest.webmanifest"))
    assert manifest["display"] == "standalone" and manifest["scope"] == "/"
    assert "start_url" not in manifest          # the page it was added from, which differs per hosted knowledge base
    for icon in [*manifest["icons"], {"src": "icon-180.png", "sizes": "180x180"}]:
        data = web.read_asset(icon["src"]).read_bytes()
        assert "{}x{}".format(*struct.unpack(">II", data[16:24])) == icon["sizes"]
    page = text("index.html")
    assert all(web.read_asset(n) for n in re.findall(r'href="([^"]+)"', page))


def test_the_org_server_serves_the_same_files_and_a_readable_sign_in_page():
    from acadus_kb.server import kbweb, pages
    from acadus_kb.server.app import _page

    class Ident:
        admin, via, email, csrf = False, "session", "bob@example.org", "x"
    page = pages.landing_page(Ident(), [])
    names = re.findall(r'(?:href|src)="/assets/([^"]+)"', page)
    assert {"phone.css", "phone.js", "manifest.webmanifest", "icon-180.png"} <= set(names)
    assert all(kbweb.asset_response(n).status_code == 200 for n in names)
    assert kbweb.asset_response("manifest.webmanifest").media_type == "application/manifest+json"
    for html in (page, _page("Sign in", ""), kbweb.error_page(404, "no"), web.LOGIN_PAGE):
        assert 'name="viewport" content="width=device-width, initial-scale=1' in html


@pytest.fixture(scope="module")
def drawn():
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    res = subprocess.run([node, str(Path(__file__).parent / "page_harness.js"), str(ASSETS), "phone"], capture_output=True, text=True)
    assert res.returncode == 0, res.stderr
    return json.loads(res.stdout)


def test_every_rail_entry_is_a_tab_or_in_the_menu(drawn):
    shell = drawn["shell"]
    rail = set(re.findall(r'class="nav" href="([^"]+)"', drawn["rail"]))
    links = [t["href"] for t in shell["tabs"]] + [i["href"] for g in shell["groups"] for i in g.get("items", [])]
    assert len(links) == len(set(links)) and set(links) == rail
    assert shell["back"] is None and shell["tabs"][0]["current"]


def test_a_record_page_has_a_way_back(drawn):
    assert drawn["recordShell"]["back"] == {"href": "#/papers", "label": "Back"}
    assert [t["label"] for t in drawn["recordShell"]["tabs"] if t["current"]] == ["Papers"]
