"""The database `OverlayBackend` against M3's interface.

Two layers: a conformance suite that runs the same calls on the SQLite file
backend, the database backend on SQLite, and the database backend on
Postgres, and expects identical answers; and M3's own KB-level overlay tests
(two users on one KB, merges, renames, queue, focus, conversion, the leak
checks), imported from test_personal_state and rerun here with every KB the
code opens wired to the database backend."""
import threading

import pytest
from server_support import DB_PARAMS, open_db, sa, temp_db_url

from acadus_kb import personal
from acadus_kb.kb import KB, KBError
from acadus_kb.server import db as D
from acadus_kb.server.overlay import DbOverlayBackend
from acadus_kb.util import now_utc

ALICE, BOB, CAROL, DAN = "alice@example.org", "bob@example.org", "carol@example.org", "dan@example.org"


def _seed(db, emails=(ALICE, BOB, CAROL, DAN), kbs=("one", "two")) -> dict:
    with db.tx() as con:
        for e in emails:
            con.execute(D.users.insert().values(email=e, name="", admin=False, created_at=now_utc()))
        ids = {}
        for slug in kbs:
            ids[slug] = con.execute(D.kbs.insert().values(slug=slug, kind="shared", name=slug, folder=f"kbs/{slug}",
                                                          created_at=now_utc()).returning(D.kbs.c.id)).scalar()
    return ids


@pytest.fixture(params=["file", *[f"db-{p}" for p in DB_PARAMS]])
def backend(request, tmp_path):
    if request.param == "file":
        yield personal.SqliteOverlayBackend(tmp_path / "overlay" / "personal.sqlite")
        return
    with temp_db_url(request.param[3:], tmp_path) as url:
        db = open_db(url)
        yield DbOverlayBackend(db, _seed(db)["one"])
        db.dispose()


# The conformance suite ----------------------------------------------------------------------------

def test_reads_on_an_empty_overlay(backend):
    assert backend.get_reading(ALICE, "p") is None and backend.list_reading(ALICE) == {}
    assert backend.get_notes(ALICE, "p") is None and backend.list_notes(ALICE) == {}
    assert backend.users() == [] and backend.get_focus(ALICE) == []
    backend.merge_papers("a", "b")
    backend.rename_paper("a", "b")
    assert backend.users() == []


def test_round_trip(backend):
    block = {"status": "read", "added_at": "2026-01-01", "read_at": None, "priority": 2.5}
    backend.set_reading(ALICE, "p", block)
    backend.set_notes(ALICE, "p", "\nnote\n")
    backend.set_reading(BOB, "p", None)
    assert backend.get_reading(ALICE, "p") == block and list(backend.get_reading(ALICE, "p")) == list(block)
    assert backend.get_notes(ALICE, "p") == "\nnote\n" and backend.get_notes(BOB, "p") is None
    backend.set_reading(ALICE, "p", None)
    assert backend.get_notes(ALICE, "p") == "\nnote\n" and backend.get_reading(ALICE, "p") is None
    assert backend.update_reading(BOB, "q", lambda old: {"status": "read" if old is None else "x"})["status"] == "read"
    assert backend.update_reading(BOB, "q", lambda old: {**old, "priority": 1}) == {"status": "read", "priority": 1}
    backend.set_focus(ALICE, ["a", "b"])
    assert backend.users() == [ALICE, BOB] and backend.get_focus(ALICE) == ["a", "b"]
    assert backend.list_reading(BOB) == {"q": {"status": "read", "priority": 1}}
    assert backend.list_notes(ALICE) == {"p": "\nnote\n"}
    backend.set_notes(ALICE, "p", "")
    assert backend.get_notes(ALICE, "p") is None and backend.users() == [ALICE, BOB]
    backend.set_focus(ALICE, [])
    assert backend.get_focus(ALICE) == [] and backend.users() == [BOB]
    backend.delete_user(BOB)
    assert backend.users() == [] and backend.list_reading(BOB) == {}


def test_unicode_and_long_notes(backend):
    text = "\nZürich, 東京, emoji \U0001F9EA\n" + "x" * 50_000
    backend.set_notes(ALICE, "p", text)
    assert backend.get_notes(ALICE, "p") == text
    backend.set_reading(ALICE, "p", {"status": "reading", "note": "ü"})
    assert backend.get_reading(ALICE, "p") == {"status": "reading", "note": "ü"}


def test_merge_folds_each_users_state(backend):
    backend.set_reading(ALICE, "keep", {"status": "unread", "added_at": "2026-01-05", "read_at": None, "priority": 4})
    backend.set_reading(ALICE, "drop", {"status": "read", "added_at": "2026-01-02", "read_at": "2026-02-01", "priority": None})
    backend.set_reading(BOB, "drop", {"status": "skimmed", "added_at": "2026-01-03", "read_at": None, "priority": None})
    backend.set_notes(BOB, "drop", "bob drop")
    backend.set_notes(BOB, "keep", "bob keep")
    backend.set_notes(CAROL, "drop", "carol only")
    backend.merge_papers("keep", "drop")
    a = backend.get_reading(ALICE, "keep")
    assert a["status"] == "read" and a["priority"] == 4 and a["added_at"] == "2026-01-02" and a["read_at"] == "2026-02-01"
    assert backend.get_reading(BOB, "keep")["status"] == "skimmed"
    assert backend.get_notes(BOB, "keep") == "bob keep\n\nbob drop"
    assert backend.get_notes(CAROL, "keep") == "carol only" and backend.get_reading(CAROL, "keep") is None
    for u in (ALICE, BOB, CAROL):
        assert backend.get_reading(u, "drop") is None and backend.get_notes(u, "drop") is None


def test_rename_replaces_rows_under_the_new_id(backend):
    backend.set_reading(ALICE, "old", {"status": "read"})
    backend.set_reading(ALICE, "new", {"status": "unread"})
    backend.set_reading(BOB, "new", {"status": "reading"})
    backend.rename_paper("old", "new")
    assert backend.get_reading(ALICE, "new") == {"status": "read"} and backend.get_reading(ALICE, "old") is None
    assert backend.get_reading(BOB, "new") == {"status": "reading"}


def test_concurrent_updates_never_lose_a_write(backend):
    """update_reading is atomic: 4 threads x 10 increments land 40 times."""
    def bump():
        for _ in range(10):
            backend.update_reading(ALICE, "p", lambda old: {"n": (old or {"n": 0})["n"] + 1})
    threads = [threading.Thread(target=bump) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert backend.get_reading(ALICE, "p") == {"n": 40}


# Database-only properties ------------------------------------------------------------------

@pytest.fixture
def dbb(db_url):
    db = open_db(db_url)
    ids = _seed(db)
    yield db, ids
    db.dispose()


def test_two_kbs_never_share_rows(dbb):
    db, ids = dbb
    one, two = DbOverlayBackend(db, ids["one"]), DbOverlayBackend(db, ids["two"])
    one.set_reading(ALICE, "p", {"status": "read"})
    one.set_notes(ALICE, "p", "secret in one")
    one.set_focus(ALICE, ["x"])
    assert two.get_reading(ALICE, "p") is None and two.list_notes(ALICE) == {} and two.get_focus(ALICE) == []
    assert two.users() == []
    two.merge_papers("q", "p")
    two.rename_paper("p", "z")
    two.delete_user(ALICE)
    assert one.get_reading(ALICE, "p") == {"status": "read"} and one.get_notes(ALICE, "p") == "secret in one"


def test_a_bound_backend_serves_one_person(dbb):
    db, ids = dbb
    DbOverlayBackend(db, ids["one"]).set_notes(BOB, "p", "bob's")
    mine = DbOverlayBackend(db, ids["one"], bound_user=ALICE)
    mine.set_reading(ALICE, "p", {"status": "read"})
    for call in (lambda: mine.get_notes(BOB, "p"), lambda: mine.list_reading(BOB), lambda: mine.set_reading(BOB, "p", None),
                 lambda: mine.get_focus(BOB), lambda: mine.delete_user(BOB)):
        with pytest.raises(KBError, match="another person"):
            call()
    assert mine.users() == [ALICE]
    assert mine.get_reading(ALICE.upper(), "p") == {"status": "read"}


def test_unknown_users_read_nothing_and_cannot_write(dbb):
    db, ids = dbb
    b = DbOverlayBackend(db, ids["one"])
    assert b.get_reading("eve@elsewhere.net", "p") is None and b.list_notes("eve@elsewhere.net") == {}
    with pytest.raises(KBError, match="no server user"):
        b.set_reading("eve@elsewhere.net", "p", {"status": "read"})


def test_deleting_a_user_or_kb_removes_their_rows(dbb):
    db, ids = dbb
    b = DbOverlayBackend(db, ids["one"])
    b.set_notes(ALICE, "p", "x")
    b.set_focus(ALICE, ["c"])
    with db.tx() as con:
        con.execute(D.users.delete().where(D.users.c.email == ALICE))
    with db.read() as con:
        assert con.execute(sa.select(sa.func.count()).select_from(D.overlays)).scalar() == 0
        assert con.execute(sa.select(sa.func.count()).select_from(D.overlay_focus)).scalar() == 0
    b.set_notes(BOB, "p", "y")
    with db.tx() as con:
        con.execute(D.kbs.delete().where(D.kbs.c.id == ids["one"]))
    with db.read() as con:
        assert con.execute(sa.select(sa.func.count()).select_from(D.overlays)).scalar() == 0


def test_migrations_are_idempotent_and_versioned(db_url):
    db = open_db(db_url)
    assert db.version() == len(D.MIGRATIONS)
    assert db.migrate() == []
    names = set(sa.inspect(db.engine).get_table_names())
    assert {"users", "groups", "memberships", "kbs", "grants", "tokens", "sessions", "overlays", "overlay_focus",
            "audit", "jobs", "schema_migrations"} <= names
    db.dispose()


# M3's KB-level suite, rerun on the database backend --------------------------------------------

import test_personal_state as m3  # noqa: E402
from test_golden_personal import golden_kb  # noqa: E402,F401

M3_TESTS = [
    "test_conversion_keeps_the_index_free_of_personal_state",
    "test_keep_notes_as_team_notes", "test_conversion_argument_errors", "test_focus_concepts_move_with_the_owner",
    "test_two_users_each_see_only_their_own_state", "test_queue_weights_follow_the_asking_users_read_papers",
    "test_mark_without_a_user_fails_clearly", "test_reads_without_a_user_see_everything_unread", "test_user_context_forms",
    "test_sql_search_and_resources_expose_nobodys_state", "test_team_notes_are_the_notes_section",
    "test_focus_command_in_a_shared_kb_is_per_user", "test_added_at_feeds_dates_in_a_shared_kb",
    "test_merging_two_papers_folds_each_users_state_separately", "test_merge_moves_state_when_only_the_dropped_paper_had_any",
    "test_a_rejected_merge_leaves_the_overlay_alone", "test_renaming_a_paper_renames_its_overlay_rows",
    "test_brief_of_a_shared_kb_has_no_reading_queue",
]
# These look at the overlay file itself, which a database-backed KB never has:
# test_round_trip_restores_every_byte (test_round_trip_moves_through_the_database below covers it),
# test_a_shared_kb_never_commits_its_overlay, test_conversion_untracks_an_overlay_that_was_tracked,
# test_validate_reports_a_tracked_overlay_in_a_shared_kb, test_a_server_backend_can_replace_the_sqlite_file.


@pytest.fixture
def db_kb(golden_kb, db_url, monkeypatch):  # noqa: F811
    """Every KB opened at the fixture's root keeps personal state in the database."""
    db = open_db(db_url)
    ids = _seed(db, kbs=("golden",))
    root = golden_kb.root
    monkeypatch.setattr(KB, "backend_factory", staticmethod(lambda kb: DbOverlayBackend(db, ids["golden"]) if kb.root == root else None))
    yield db
    db.dispose()


@pytest.fixture
def gkb(db_kb, golden_kb):  # noqa: F811
    m3.git_init(golden_kb.root)
    return KB(golden_kb.root)


@pytest.fixture
def shared(gkb, capsys):
    res = m3.cli(capsys, "kind", "set", "shared", "--owner", ALICE)
    assert res["status"] == "success", res
    assert not (gkb.root / "overlay" / "personal.sqlite").exists(), "the database holds the overlay, not a file"
    return KB(gkb.root)


def _m3(name):
    fn = getattr(m3, name)

    def test(**kw):
        return fn(**kw)
    import inspect
    params = [inspect.Parameter(p, inspect.Parameter.KEYWORD_ONLY) for p in inspect.signature(fn).parameters]
    test.__signature__ = inspect.Signature(params)
    test.__name__ = f"{name}_on_db"
    test.__doc__ = fn.__doc__
    return test


for _name in M3_TESTS:
    globals()[f"{_name}_on_db"] = _m3(_name)


def test_round_trip_moves_through_the_database(gkb, db_kb, capsys):
    """M3's byte-for-byte round trip, with the owner's state parked in the overlays table."""
    before = m3.tree(gkb.root)
    res = m3.cli(capsys, "kind", "set", "shared", "--owner", ALICE.upper())
    assert res["status"] == "success" and res["reading_moved"] == 6 and res["notes_moved"] == 2
    assert not any(k.startswith("overlay/") for k in m3.tree(gkb.root))
    with db_kb.read() as con:
        rows = con.execute(sa.select(D.overlays.c.node_id, D.overlays.c.notes)).all()
    assert len(rows) == 6 and sum(1 for r in rows if r.notes) == 2
    res = m3.cli(capsys, "kind", "set", "personal", "--from-user", ALICE)
    assert res["status"] == "success" and res["reading_restored"] == 6 and res["notes_restored"] == 2
    after = m3.tree(gkb.root)
    cb, ca = before.pop("acadus-kb.toml").decode(), after.pop("acadus-kb.toml").decode()
    assert ca.replace('kind = "personal"\n', "") == cb.replace('kind = "personal"\n', "")
    assert after == before
    with db_kb.read() as con:
        assert con.execute(sa.select(sa.func.count()).select_from(D.overlays)).scalar() == 0
