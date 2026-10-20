"""Subscriptions: config, pulling a snapshot into a mirror, and the guards
around the tarball and the token. Reads across layers are in
test_federation_reads.py; every server here is a local fake."""
import json
import os
import shutil

import pytest
from fedhelpers import TOKEN, Hub, commit_all, head, make_kb, paper_pdf, run_sync, subscribe, tar_of

from acadus_kb import upstreams as up
from acadus_kb.kb import KB, KBError, Store


@pytest.fixture
def hub():
    h = Hub().start()
    yield h
    h.stop()


@pytest.fixture(scope="session")
def hax_template(tmp_path_factory):
    """An upstream KB with one carded paper, committed; built once, copied for each test."""
    kb = make_kb(tmp_path_factory.mktemp("hax1"), "hax", None)
    paper_pdf(kb.root / "inbox", "p", doi="10.1000/hax.1")
    run_sync(kb)
    return kb


@pytest.fixture
def hax(hax_template, tmp_path):
    shutil.copytree(hax_template.root, tmp_path / "hax", symlinks=True)
    return KB(tmp_path / "hax")


@pytest.fixture
def mine(tmp_path, hub, hax, monkeypatch):
    hub.repos["hax"] = hax.root
    monkeypatch.setenv("HAX_TOKEN", TOKEN)
    return subscribe(make_kb(tmp_path, "mine", None), {"name": "hax", "url": hub.url("hax"), "token_env": "HAX_TOKEN"})


def pull(kb, name=None, **kw):
    return up.pull(kb, name, **kw)


def files_under(root):
    return sorted(p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file())


# Config -----------------------------------------------------------------------------------

def test_the_config_names_each_upstream(mine):
    [u] = up.upstream_list(mine)
    assert (u.name, u.token_env, u.alias, u.hosted_slug()) == ("hax", "HAX_TOKEN", "up_hax", "hax")
    assert u.snapshot_url.endswith("/kb/hax/api/snapshot") and u.max_mb == 500


@pytest.mark.parametrize("entry,message", [
    ({"name": "Bad Name", "url": "https://x.org/kb/a"}, "name must be"),
    ({"name": "local", "url": "https://x.org/kb/a"}, "reserved"),
    ({"name": "all", "url": "https://x.org/kb/a"}, "reserved"),
    ({"name": "a"}, "exactly one of url"),
    ({"name": "a", "url": "https://x.org/kb/a", "path": "../b"}, "exactly one of url"),
    ({"name": "a", "url": "ftp://x.org/kb/a"}, "http or https"),
    ({"name": "a", "url": "https://user:pw@x.org/kb/a"}, "credentials"),
    ({"name": "a", "url": "https://x.org/kb/a?token=abc"}, "credentials"),
    ({"name": "a", "url": "http://kb.example.org/kb/a"}, "plain http"),
    ({"name": "a", "url": "https://x.org/kb/a", "token_env": "acadus_pat_abc-def"}, "environment variable"),
    ({"name": "a", "url": "https://x.org/kb/a", "max_mb": -1}, "max_mb"),
])
def test_a_bad_upstream_entry_is_an_error_that_names_it(tmp_path, entry, message):
    kb = subscribe(make_kb(tmp_path, "k", None), entry)
    with pytest.raises(KBError, match=message):
        up.upstream_list(kb)


def test_names_must_be_unique_and_their_sql_aliases_too(tmp_path):
    kb = subscribe(make_kb(tmp_path, "k", None), {"name": "a", "path": "x"}, {"name": "a", "path": "y"})
    with pytest.raises(KBError, match="twice"):
        up.upstream_list(kb)
    kb = subscribe(make_kb(tmp_path, "k2", None), {"name": "a-b", "path": "x"}, {"name": "a_b", "path": "y"})
    with pytest.raises(KBError, match="collides"):
        up.upstream_list(kb)


def test_plain_http_is_accepted_for_loopback_only(tmp_path):
    kb = subscribe(make_kb(tmp_path, "k", None), {"name": "a", "url": "http://localhost:8080/kb/a"})
    assert up.upstream_list(kb)[0].url.startswith("http://localhost")


# Pulling ----------------------------------------------------------------------------------

def test_a_pull_builds_the_mirror_and_records_what_it_fetched(mine, hax, hub):
    res = pull(mine)
    assert res["status"] == "success"
    [r] = res["upstreams"]
    assert r["status"] == "pulled" and r["papers"] == 1 and r["head"] == head(hax.root)
    root = up.mirror_root(mine, "hax")
    assert (root / ".acadus-kb" / "index.sqlite").exists()
    meta = json.loads(up.meta_path(mine, "hax").read_text())
    assert meta["etag"] == f'"{head(hax.root)}"' and meta["head"] == head(hax.root) and meta["pulled_at"] and meta["kind"] == "personal"
    assert meta["source"] == hub.url("hax") and meta["papers"] == 1
    # The mirror is a KB: its records read like any other.
    assert len(Store(up.layer_kb(mine, "hax")).paper_ids()) == 1
    # The request carried the bearer token and, the first time, no validator.
    assert hub.requests[0]["auth"] == f"Bearer {TOKEN}" and hub.requests[0]["if_none_match"] is None


def test_a_mirror_keeps_only_records_and_vocabulary(mine, hax, hub):
    (hax.root / "overlay").mkdir()
    (hax.root / "overlay" / "personal.sqlite").write_text("private")
    (hax.root / ".env").write_text("ACADUS_WEB_TOKEN=secret")
    (hax.root / "notes.txt").write_text("stray")
    commit_all(hax)   # an unusually committed overlay and .env: the server drops them, and the mirror drops the rest
    pull(mine)
    names = files_under(up.mirror_root(mine, "hax"))
    assert not [n for n in names if n.startswith(("overlay/", "prompts/", "schema/", "inbox/", "briefs/")) or n in (".env", "notes.txt", "README.md")]
    assert "acadus-kb.toml" in names and any(n.startswith("papers/") for n in names)


def test_the_token_is_never_written_anywhere(mine, hax, hub):
    pull(mine)
    for p in mine.root.rglob("*"):
        if p.is_file() and ".git/" not in p.as_posix():
            assert TOKEN.encode() not in p.read_bytes(), p
    assert "acadus_pat" not in json.dumps(up.status(mine, up.upstream_list(mine)[0]))


def test_a_second_pull_sends_the_etag_and_a_304_leaves_the_mirror_alone(mine, hax, hub):
    pull(mine)
    root = up.mirror_root(mine, "hax")
    before = {p: p.stat().st_mtime_ns for p in root.rglob("*") if p.is_file()}
    first = json.loads(up.meta_path(mine, "hax").read_text())
    res = pull(mine)
    assert res["upstreams"][0]["status"] == "unchanged"
    assert hub.requests[-1]["if_none_match"] == f'"{head(hax.root)}"'
    assert {p: p.stat().st_mtime_ns for p in root.rglob("*") if p.is_file()} == before
    again = json.loads(up.meta_path(mine, "hax").read_text())
    assert again["pulled_at"] == first["pulled_at"] and again["checked_at"] >= first["checked_at"]


def test_a_mirror_older_than_the_upstream_is_replaced(mine, hax, hub):
    pull(mine)
    old = head(hax.root)
    paper_pdf(hax.root / "inbox", "q", title="Annual Report on Assistants", authors=["Grace Hopper"], arxiv=None, doi="10.1000/hax.2")
    run_sync(hax)
    assert head(hax.root) != old
    res = pull(mine)
    assert res["upstreams"][0]["status"] == "pulled" and res["upstreams"][0]["papers"] == 2
    assert up.read_meta(mine, "hax")["head"] == head(hax.root)
    assert len(Store(up.layer_kb(mine, "hax")).paper_ids()) == 2


def test_force_downloads_again(mine, hax, hub):
    pull(mine)
    assert pull(mine, force=True)["upstreams"][0]["status"] == "pulled"
    assert hub.requests[-1]["if_none_match"] is None


@pytest.mark.parametrize("status", [401, 403, 404])
def test_losing_access_marks_the_mirror_stale_and_keeps_it_readable(mine, hax, hub, status):
    pull(mine)
    if status == 401:
        hub.tokens.clear()
    elif status == 403:
        hub.override["hax"] = (403, {}, b"{}")
    else:
        hub.tokens[TOKEN] = {"other"}      # the token still works, but not for this KB
    res = pull(mine)
    [r] = res["upstreams"]
    assert r["status"] == "stale" and str(status) in r["reason"] and res["status"] == "partial"
    st = up.status(mine, up.upstream_list(mine)[0])
    assert st["stale"] and st["pulled"] and st["stale_since"] and st["pulled_at"]
    assert len(Store(up.layer_kb(mine, "hax")).paper_ids()) == 1       # still readable offline
    sel = up.select_layers(mine, "all")
    assert sel.names == ["local", "hax"] and "access was lost" in sel.warnings[0]
    # Access comes back: the next pull clears the mark.
    hub.tokens[TOKEN] = {"*"}
    hub.override.clear()
    assert pull(mine)["upstreams"][0]["status"] in ("pulled", "unchanged")
    assert not up.status(mine, up.upstream_list(mine)[0])["stale"]


def test_no_access_and_no_mirror_is_a_failure_and_creates_nothing(mine, hub):
    hub.tokens[TOKEN] = {"other"}
    res = pull(mine)
    assert res["upstreams"][0]["status"] == "failed" and "404" in res["upstreams"][0]["reason"]
    assert not up.mirror_root(mine, "hax").exists() and not up.meta_path(mine, "hax").exists()
    with pytest.raises(KBError, match="not been pulled"):
        up.layer_kb(mine, "hax")


def test_an_unreachable_server_leaves_the_mirror_in_use(mine, hub):
    pull(mine)
    hub.stop()
    res = pull(mine)
    assert res["upstreams"][0]["status"] == "failed" and "could not reach" in res["upstreams"][0]["reason"]
    assert up.read_meta(mine, "hax")["last_error"] and not up.read_meta(mine, "hax")["stale"]
    assert len(Store(up.layer_kb(mine, "hax")).paper_ids()) == 1


def test_offline_reads_from_the_mirror_and_pull_says_so(mine):
    pull(mine)
    res = pull(mine, offline=True)
    assert res["upstreams"][0]["status"] == "offline"
    assert up.select_layers(mine, "all").names == ["local", "hax"]


def test_a_missing_token_variable_is_named_but_a_set_one_is_never_shown(mine, hub, monkeypatch):
    monkeypatch.delenv("HAX_TOKEN")
    res = pull(mine)
    reason = res["upstreams"][0]["reason"]
    assert res["upstreams"][0]["status"] == "failed" and "HAX_TOKEN" in reason
    monkeypatch.setenv("HAX_TOKEN", TOKEN)
    hub.override["hax"] = (500, {}, b"server error mentioning nothing")
    res = pull(mine)
    assert TOKEN not in json.dumps(res) and "500" in res["upstreams"][0]["reason"]


def test_an_error_never_prints_the_token(mine, hub, capsys, caplog):
    hub.override["hax"] = (200, {}, b"not a tarball")
    res = pull(mine)
    assert res["upstreams"][0]["status"] == "failed"
    out = capsys.readouterr()
    assert TOKEN not in out.out + out.err + caplog.text + json.dumps(res)


def test_pulling_a_name_that_is_not_configured_is_an_error(mine):
    with pytest.raises(KBError, match="no upstream named 'nope'"):
        pull(mine, "nope")


# The tarball is untrusted -----------------------------------------------------------------

GOOD = [("acadus-kb.toml", b'[kb]\nname = "x"\n'), ("papers/.gitkeep", b"")]


@pytest.mark.parametrize("name", ["../evil.md", "papers/../../evil.md", "/etc/evil.md", "papers/..\\..\\evil.md", "C:/evil.md"])
def test_a_path_that_leaves_the_mirror_stops_the_pull(mine, hub, tmp_path, name):
    pull(mine)
    mirror_files = files_under(up.mirror_root(mine, "hax"))
    hub.override["hax"] = (200, {"ETag": '"evil"'}, tar_of(GOOD + [(name, b"pwned")]))
    res = pull(mine, force=True)
    assert res["upstreams"][0]["status"] == "failed" and "path" in res["upstreams"][0]["reason"]
    assert files_under(up.mirror_root(mine, "hax")) == mirror_files          # the previous mirror is untouched
    assert not list((mine.root / ".acadus-kb" / "upstreams").glob(".tmp-*"))
    assert not (tmp_path / "evil.md").exists() and not (mine.root.parent / "evil.md").exists() and not (mine.root / "evil.md").exists()


def test_links_are_never_followed_or_written(mine, hub, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "secret.md").write_text("secret")
    body = tar_of(GOOD + [("papers/link.md", {"type": "symlink", "link": str(outside / "secret.md")}),
                          ("papers", {"type": "symlink", "link": str(outside)}),
                          ("concepts/hard.md", {"type": "hardlink", "link": "/etc/passwd"}),
                          ("papers/pipe", {"type": "fifo"}),
                          ("papers/after.md", b"---\nnot a record\n---\n")])
    hub.override["hax"] = (200, {"ETag": '"links"'}, body)
    res = pull(mine)
    [r] = res["upstreams"]
    assert r["status"] == "pulled" and r["skipped_links"] == 3
    root = up.mirror_root(mine, "hax")
    assert not [p for p in root.rglob("*") if p.is_symlink()]
    assert not (root / "papers" / "link.md").exists() and not (root / "concepts" / "hard.md").exists()
    assert (outside / "secret.md").read_text() == "secret" and not list(outside.glob("after*"))


def test_files_outside_the_allow_list_are_dropped(mine, hub):
    body = tar_of(GOOD + [(".env", b"SECRET=1"), ("overlay/reading.json", b"{}"), ("prompts/card.md", b"x"),
                          ("registry/sources.json", b"{}"), ("proposals/open/p.json", b"{}"), ("proposals/resolved/p.json", b"{}")])
    hub.override["hax"] = (200, {"ETag": '"x"'}, body)
    pull(mine)
    names = files_under(up.mirror_root(mine, "hax"))
    assert "proposals/resolved/p.json" in names
    assert not [n for n in names if n in (".env", "registry/sources.json", "prompts/card.md") or n.startswith(("overlay", "proposals/open"))]


def test_a_snapshot_that_is_not_a_knowledge_base_is_refused(mine, hub):
    pull(mine)
    for body in (tar_of([("hello.txt", b"hi")]), b"\x1f\x8b garbage", b""):
        hub.override["hax"] = (200, {"ETag": '"x"'}, body)
        res = pull(mine, force=True)
        assert res["upstreams"][0]["status"] == "failed"
        assert len(Store(up.layer_kb(mine, "hax")).paper_ids()) == 1


def test_the_download_is_capped(mine, hub):
    pull(mine)
    cfg = mine.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('name = "hax"', 'name = "hax"\nmax_mb = 0.01'))
    kb = KB(mine.root)
    big = tar_of(GOOD + [("papers/big.md", b"x" * 40_000)])
    hub.override["hax"] = (200, {"ETag": '"big"'}, big)
    res = pull(kb, force=True)
    assert res["upstreams"][0]["status"] == "failed" and "cap" in res["upstreams"][0]["reason"]
    assert len(Store(up.layer_kb(kb, "hax")).paper_ids()) == 1


def test_a_download_without_a_length_is_capped_as_it_streams(tmp_path, mine, hub, monkeypatch):
    # The fake server always sends a length; call the downloader against a chunked body instead.
    import requests
    cfg = mine.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().replace('name = "hax"', 'name = "hax"\nmax_mb = 0.01'))
    kb = KB(mine.root)

    class Resp:
        status_code = 200
        headers = {"ETag": '"s"'}

        def iter_content(self, n):
            for _ in range(100):
                yield b"x" * 1000

        def __enter__(self):
            return self

        def __exit__(self, *a):
            pass

    monkeypatch.setattr(requests.Session, "get", lambda self, *a, **k: Resp())
    out = tmp_path / "dl.tar"
    got = up._download(kb, up.upstream_list(kb)[0], out, None, False)
    assert got["status"] == "failed" and "cap" in got["reason"]


def test_a_decompression_bomb_is_stopped_by_the_unpacked_size(mine, tmp_path):
    src = tmp_path / "bomb.tar"
    src.write_bytes(tar_of(GOOD + [("papers/zeros.md", b"\0" * 3_000_000)]))
    import gzip
    gz = tmp_path / "bomb.tar.gz"
    gz.write_bytes(gzip.compress(src.read_bytes()))
    assert gz.stat().st_size < 20_000
    with pytest.raises(up.UnsafeArchive, match="more than"):
        up.extract_snapshot(gz, tmp_path / "out", 1_000_000)


# Interrupted and failed pulls ---------------------------------------------------------------

def test_a_pull_that_fails_while_indexing_keeps_the_previous_mirror(mine, hax, hub, monkeypatch):
    pull(mine)
    paper_pdf(hax.root / "inbox", "q", title="Another Study", authors=["Grace Hopper"], arxiv=None, doi="10.1000/hax.3")
    run_sync(hax)
    with monkeypatch.context() as m:
        m.setattr(up, "_build_mirror", lambda tmp, kb=None: (_ for _ in ()).throw(KBError("disk full")))
        res = pull(mine)
    assert res["upstreams"][0]["status"] == "failed"
    assert len(Store(up.layer_kb(mine, "hax")).paper_ids()) == 1
    assert up.read_meta(mine, "hax")["head"] != head(hax.root)          # the recorded ETag still describes the old mirror
    assert pull(mine)["upstreams"][0]["status"] == "pulled"


def test_a_pull_killed_between_the_two_renames_is_recovered(mine):
    pull(mine)
    root = up.mirror_root(mine, "hax")
    old = root.with_name(".old-hax-999")
    os.replace(root, old)               # the state a kill leaves: the old mirror moved aside, the new one not in yet
    assert not root.exists()
    assert up.has_mirror(mine, "hax") and root.exists() and not old.exists()
    assert len(Store(up.layer_kb(mine, "hax")).paper_ids()) == 1


def test_leftover_temp_folders_are_cleared_by_the_next_pull(mine):
    base = mine.root / ".acadus-kb" / "upstreams"
    base.mkdir(parents=True)
    (base / ".tmp-hax-dead").mkdir()
    (base / ".tmp-hax-dead" / "x").write_text("half")
    pull(mine)
    assert not list(base.glob(".tmp-*"))


# Local folders ---------------------------------------------------------------------------------

def test_a_local_folder_is_an_upstream_and_pulls_its_committed_state(tmp_path, hax):
    kb = subscribe(make_kb(tmp_path, "mine", None), {"name": "team", "path": str(hax.root)})
    res = pull(kb)
    assert res["upstreams"][0]["status"] == "pulled" and res["upstreams"][0]["head"] == head(hax.root)
    assert pull(kb)["upstreams"][0]["status"] == "unchanged"
    # Uncommitted work in the upstream folder is not part of the snapshot.
    (hax.root / "papers" / "draft.md").write_text("---\npaper_id: draft\n---\n")
    assert pull(kb)["upstreams"][0]["status"] == "unchanged"
    assert "papers/draft.md" not in files_under(up.mirror_root(kb, "team"))


def test_a_folder_that_is_not_a_git_repository_is_snapshotted_from_its_files(tmp_path, hax):
    plain = tmp_path / "plain"
    shutil.copytree(hax.root, plain, ignore=shutil.ignore_patterns(".git", ".acadus-kb"))
    kb = subscribe(make_kb(tmp_path, "mine", None), {"name": "plain", "path": str(plain)})
    assert pull(kb)["upstreams"][0]["status"] == "pulled"
    assert pull(kb)["upstreams"][0]["status"] == "unchanged"
    (plain / "papers" / "extra.md").write_text("x")
    assert pull(kb)["upstreams"][0]["status"] == "pulled"
    assert "papers/extra.md" not in files_under(up.mirror_root(kb, "plain"))      # not a readable record: left out


def test_a_missing_folder_and_this_knowledge_base_itself_are_refused(tmp_path):
    kb = subscribe(make_kb(tmp_path, "mine", None), {"name": "gone", "path": str(tmp_path / "nowhere")}, {"name": "me", "path": "."})
    res = pull(kb)
    assert [r["status"] for r in res["upstreams"]] == ["failed", "failed"]
    assert "does not exist" in res["upstreams"][0]["reason"] and "itself" in res["upstreams"][1]["reason"]


def test_a_personal_upstream_loses_its_owners_reading_state_and_notes_in_the_mirror(tmp_path, hax):
    store = Store(hax)
    rel = store.paper_rel(store.paper_ids()[0])
    text = (hax.root / rel).read_text()
    assert "\nreading:" in text
    (hax.root / rel).write_text(text.rstrip("\n") + "\nMy private reading notes.\n")
    commit_all(hax)
    kb = subscribe(make_kb(tmp_path, "mine", None), {"name": "friend", "path": str(hax.root)})
    pull(kb)
    mirrored = (up.mirror_root(kb, "friend") / rel).read_text()
    assert "reading:" not in mirrored and "private reading notes" not in mirrored
    con = __import__("sqlite3").connect(up.layer_kb(kb, "friend").index_path)
    assert con.execute("SELECT status FROM nodes WHERE kind = 'paper'").fetchall() == [(None,)]


# Pruning and removal ---------------------------------------------------------------------------

def test_pull_removes_the_mirror_of_an_upstream_no_longer_configured(mine, tmp_path):
    pull(mine)
    cfg = mine.root / "acadus-kb.toml"
    cfg.write_text(cfg.read_text().split("[[upstreams]]")[0])
    kb = KB(mine.root)
    assert up.mirror_root(kb, "hax").exists()
    res = pull(kb)
    assert res["pruned"] == ["hax"] and not up.mirror_root(kb, "hax").exists() and not up.meta_path(kb, "hax").exists()


def test_a_kb_without_upstreams_has_nothing_to_pull(tmp_path):
    kb = make_kb(tmp_path, "plain", None)
    assert pull(kb)["status"] == "nothing-to-do"
    assert not (kb.root / ".acadus-kb" / "upstreams").exists()


# A server that hosts the upstream itself ---------------------------------------------------------

def test_a_server_resolver_replaces_the_mirror(tmp_path, hax):
    kb = subscribe(make_kb(tmp_path, "mine", None), {"name": "hax", "url": "https://kb.example.org/kb/hax"})
    kb.upstream_resolver = lambda u: KB(hax.root) if u.hosted_slug() == "hax" else None
    assert pull(kb)["upstreams"][0]["status"] == "hosted"
    assert up.layer_kb(kb, "hax").root == hax.root.resolve()
    assert up.select_layers(kb, "all").names == ["local", "hax"]
    kb.upstream_resolver = lambda u: None
    with pytest.raises(KBError, match="not available"):
        up.layer_kb(kb, "hax")


# Selection --------------------------------------------------------------------------------------

def test_layer_selection(mine):
    assert up.select_layers(mine).names == ["local"] and up.select_layers(mine).warnings        # never pulled: skipped, with a note
    with pytest.raises(KBError, match="not been pulled"):
        up.select_layers(mine, "hax")
    pull(mine)
    assert up.select_layers(mine).names == ["local", "hax"]
    assert up.select_layers(mine, "hax").names == ["hax"]
    assert up.select_layers(mine, "local").names == ["local"]
    assert up.select_layers(mine, "hax,local").names == ["local", "hax"]
    assert up.select_layers(mine, None, default=("hax",)).names == ["hax"]
    with pytest.raises(KBError, match="no layer named 'nope'"):
        up.select_layers(mine, "nope")


def test_without_upstreams_only_local_and_all_are_layers(tmp_path):
    kb = make_kb(tmp_path, "k", None)
    for layer in (None, "local", "all"):
        s = up.select_layers(kb, layer)
        assert (s.names, s.federated) == (["local"], False)
    with pytest.raises(KBError, match="no upstream named 'hax'"):
        up.select_layers(kb, "hax")


# doctor ---------------------------------------------------------------------------------------

def test_doctor_reports_each_upstream_and_its_token_variable_without_the_token(mine, monkeypatch):
    from acadus_kb.doctor import check
    pull(mine)
    rows = {c["check"]: c for c in check(mine)["checks"] if c["check"].startswith("upstream")}
    assert rows["upstream: hax"]["ok"] and "$HAX_TOKEN is set" in rows["upstream: hax"]["detail"] and "pulled" in rows["upstream: hax"]["detail"]
    assert TOKEN not in json.dumps(rows)
    monkeypatch.delenv("HAX_TOKEN")
    row = next(c for c in check(mine)["checks"] if c["check"] == "upstream: hax")
    assert not row["ok"] and row["level"] == "warning" and "NOT set" in row["detail"]


def test_doctor_names_a_bad_upstream_entry(tmp_path):
    from acadus_kb.doctor import check
    kb = subscribe(make_kb(tmp_path, "k", None), {"name": "Bad Name", "path": "x"})
    row = next(c for c in check(kb)["checks"] if c["check"] == "upstreams")
    assert row["level"] == "error" and "name must be" in row["detail"]
