"""The org server's paper cache and ledger: the `/api/cache/...` routes, the
store behind them, first write wins, candidate search at scale (work ids and
MinHash LSH bands), what a lookup leaves behind, and who sees which ledger rows."""
import base64
import json
import logging
import random
import struct
import threading

import pytest
from cachehelpers import AUTHORS, TITLE
from server_support import build_org, make_cfg, sa

from acadus_kb import fingerprint as fp
from acadus_kb import papercache as pc
from acadus_kb.server import cachestore as CS
from acadus_kb.server import db as D
from acadus_kb.util import now_utc, sha256_text

ADMIN = "root@example.org"
ALICE, BOB, CAROL, DAVE = "alice@example.org", "bob@example.org", "carol@example.org", "dave@example.org"
VERSION = "card-abc123"
CARD = {"summary": "Reliance tracks reliability.", "claims": [{"text": "Over-reliance in 41% of sessions.",
                                                              "evidence": "Developers over-relied on suggestions in 41 percent of sessions."}],
        "concept_candidates": [], "challenge_candidates": [], "related_work_mentions": []}


def meta_of(title=TITLE, ids=None, year=2024, authors=None):
    return {"source_ids": ids if ids is not None else {"arxiv": "2401.00001"}, "title": title, "authors": authors or AUTHORS,
            "year": year, "venue": None, "abstract": "An abstract the metadata service gave.", "text_source": "arxiv-pdf"}


def record(text="Developers over-relied on suggestions in 41 percent of sessions. " * 20, title=TITLE, ids=None, card=None,
           cost=0.31, version=VERSION, year=2024, fingerprint="text", producer="claimed@elsewhere.test"):
    rec = pc.build_record({"source_ids": ids if ids is not None else {"arxiv": "2401.00001"}, "title": title, "authors": AUTHORS,
                           "year": year, "venue": None, "abstract": None, "extraction": {"text_source": "arxiv-pdf"}},
                          text, sha256_text(text), version, card or CARD, "claude-sonnet-5-5", "high", producer, cost)
    if fingerprint != "text":
        rec["fingerprint"] = fingerprint
    return rec


def signature(items) -> dict:
    """A fingerprint of a set of integers, made the way `fingerprint` makes one from shingles."""
    sig = [min((a * x + b) % fp._PRIME for x in items) & 0xFFFFFFFF for a, b in fp._coefficients()]
    return {"kind": fp.KIND, "signature": base64.b64encode(struct.pack(f">{fp.PERMUTATIONS}I", *sig)).decode("ascii")}


def pair_with_jaccard(j: float, n: int = 400, seed: int = 0) -> tuple[dict, dict]:
    """Two fingerprints of sets of n items each whose true Jaccard similarity is j."""
    rng = random.Random(seed)
    shared = round(2 * n * j / (1 + j))
    pool = rng.sample(range(1 << 40), 2 * n)
    common, a_only, b_only = pool[:shared], pool[shared:n], pool[n:2 * n - shared]
    return signature(common + a_only), signature(common + b_only)


@pytest.fixture
def o(org):
    org.kb("hall", owner=ALICE)
    org.kb("ml4se", owner=CAROL)
    for who in (ALICE, BOB, CAROL, DAVE):
        org.pat(who)
    return org


def publish(client, rec):
    return client.post("/api/cache/records", json=rec)


def count(o, table):
    with o.db.read() as con:
        return con.execute(sa.select(sa.func.count()).select_from(table)).scalar()


# Round trip, producer, first write wins -------------------------------------------------------

def test_a_published_record_is_found_by_anyone_with_the_producer_the_server_saw(o):
    rec = {**record(), "created_at": "2001-01-01T00:00:00Z"}
    r = publish(o.as_user(ALICE), rec)
    assert r.status_code == 201 and r.json() == {"stored": True, "key": rec["key"]}
    got = o.as_user(BOB).get(f"/api/cache/records/{VERSION}/{rec['text_hash']}")
    assert got.status_code == 200
    body = got.json()
    assert body["card"] == CARD and body["producer"] == ALICE, "the claimed producer is replaced by the authenticated user"
    assert body["created_at"] != rec["created_at"] and body["cost_usd"] == 0.31 and body["model"] == "claude-sonnet-5-5"
    assert body["meta"]["title"] == TITLE and body["fingerprint"] == rec["fingerprint"]
    assert pc.valid_record(body, rec["text_hash"], VERSION)
    miss = o.as_user(BOB).get(f"/api/cache/records/{VERSION}/{sha256_text('another text')}")
    assert miss.status_code == 404
    assert o.as_user(BOB).get(f"/api/cache/records/other-version/{rec['text_hash']}").status_code == 404
    assert o.as_user(BOB).get("/api/cache/records/..%2f/not-a-hash").status_code == 404


def test_the_first_write_of_a_key_wins(o):
    first = record(card=CARD)
    other = {**CARD, "summary": "A different card for the same key."}
    assert publish(o.as_user(ALICE), first).status_code == 201
    again = publish(o.as_user(BOB), {**first, "card": other})
    assert again.status_code == 200 and again.json()["stored"] is False
    got = o.as_user(CAROL).get(f"/api/cache/records/{VERSION}/{first['text_hash']}").json()
    assert got["card"] == CARD and got["producer"] == ALICE
    assert count(o, D.cache_entries) == 1


def test_concurrent_publishes_of_one_key_leave_one_record_and_one_set_of_index_rows(o):
    rec = record(ids={"doi": "10.1000/xyz", "arxiv": "2401.00001"})
    wins, errors = [], []

    def go(i):
        try:
            wins.append(o.srv.cache.publish({**rec, "card": {**CARD, "summary": f"writer {i}"}}, f"w{i}@example.org"))
        except Exception as e:  # pragma: no cover - the assertion below reports it
            errors.append(e)
    threads = [threading.Thread(target=go, args=(i,)) for i in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert not errors and sorted(wins) == [False] * 7 + [True]
    assert count(o, D.cache_entries) == 1
    expected = len(CS._index_rows(rec["key"], rec["meta"], rec["fingerprint"]))
    assert count(o, D.cache_index) == expected


# Who may call what ----------------------------------------------------------------------------

def test_every_cache_route_needs_sign_in(o):
    anon = o.client()
    rec = record()
    for r in (anon.get(f"/api/cache/records/{VERSION}/{rec['text_hash']}"), anon.get(f"/api/cache/candidates?card_version={VERSION}"),
              anon.post("/api/cache/records", json=rec), anon.get("/api/cache/stats"), anon.get("/api/ledger")):
        assert r.status_code == 401


def test_a_kb_scoped_token_can_look_up_but_not_publish_or_read_the_ledger(o):
    rec = record()
    assert publish(o.as_user(ALICE), rec).status_code == 201
    o.admin.add_grant("test", "hall", "user", BOB, "reader")
    scoped = o.as_user(BOB, kb="hall")      # limited to hall; the cache is the server's, so lookups still work
    assert scoped.get(f"/api/cache/records/{VERSION}/{rec['text_hash']}").status_code == 200
    assert scoped.get(f"/api/cache/records/{VERSION}/{sha256_text('x')}").status_code == 404
    assert scoped.get(f"/api/cache/candidates?card_version={VERSION}&arxiv=2401.00001").json()["entries"]
    assert scoped.get("/api/cache/stats").status_code == 200
    assert publish(scoped, record(text="a text only the scoped token knows. " * 30)).status_code == 403
    assert scoped.get("/api/ledger").status_code == 403


def test_a_read_only_token_can_look_up_but_not_publish(o):
    rec = record()
    assert publish(o.as_user(ALICE), rec).status_code == 201
    ro = o.as_user(BOB, read_only=True)
    assert ro.get(f"/api/cache/records/{VERSION}/{rec['text_hash']}").status_code == 200
    assert publish(ro, record(text="read only. " * 40)).status_code == 403
    assert count(o, D.cache_entries) == 1


# Malformed and oversized publishes ------------------------------------------------------------

def bad_bodies():
    good = record()
    yield "not json", b"{nope"
    yield "an array", json.dumps([good]).encode()
    yield "empty", json.dumps({}).encode()
    yield "format", json.dumps({**good, "format": 2}).encode()
    yield "text hash", json.dumps({**good, "text_hash": "abc"}).encode()
    yield "version", json.dumps({**good, "card_version": "has spaces"}).encode()
    yield "key", json.dumps({**good, "key": "0" * 64}).encode()
    yield "fingerprint", json.dumps({**good, "fingerprint": {"kind": fp.KIND, "signature": "AAAA"}}).encode()
    yield "fingerprint kind", json.dumps({**good, "fingerprint": {"kind": "other", "signature": good["fingerprint"]["signature"]}}).encode()
    yield "card", json.dumps({**good, "card": []}).encode()
    yield "claims", json.dumps({**good, "card": {"claims": "none"}}).encode()
    yield "cost", json.dumps({**good, "cost_usd": -1}).encode()
    yield "year", json.dumps({**good, "meta": {**good["meta"], "year": "2024"}}).encode()
    yield "authors", json.dumps({**good, "meta": {**good["meta"], "authors": ["x"] * 500}}).encode()
    yield "title", json.dumps({**good, "meta": {**good["meta"], "title": "t" * 5000}}).encode()
    yield "meta", json.dumps({**good, "meta": []}).encode()


def test_a_malformed_publish_is_a_400_and_stores_nothing(o):
    c = o.as_user(ALICE)
    for what, body in bad_bodies():
        r = c.post("/api/cache/records", content=body, headers={"content-type": "application/json"})
        assert r.status_code == 400, (what, r.status_code, r.text)
        assert "error" in r.json()
    assert count(o, D.cache_entries) == 0 and count(o, D.cache_index) == 0


def test_a_record_over_the_size_cap_is_a_400_with_the_cap_named(o):
    c = o.as_user(ALICE)
    big = record(card={**CARD, "blob": "x" * (300 * 1024)})
    r = publish(c, big)
    assert r.status_code == 400 and "cache.max_record_kb" in r.json()["error"]
    huge = c.post("/api/cache/records", content=b"{" + b" " * (6 * 1024 * 1024) + b"}", headers={"content-type": "application/json"})
    assert huge.status_code == 400 and "cache.max_record_kb" in huge.json()["error"]
    assert count(o, D.cache_entries) == 0
    assert publish(c, record(card={**CARD, "blob": "x" * (100 * 1024)})).status_code == 201


def test_the_size_cap_is_configurable(tmp_path, db_url, server_env):
    o = build_org(make_cfg(tmp_path, db_url, cache={"max_record_kb": 8}))
    try:
        o.admin.add_user("test", ALICE)
        c = o.as_user(ALICE)
        assert publish(c, record(card={**CARD, "blob": "x" * 20_000})).status_code == 400
        assert publish(c, record()).status_code == 201
    finally:
        o.worker.shutdown(timeout=5)
        o.db.dispose()


def test_a_fingerprint_that_does_not_belong_to_the_text_hash_is_accepted(o):
    """The server never sees the text, so it cannot tell. It checks the signature's shape and the key's digest;
    a publisher that sends a fingerprint of some other text is trusted as far as any signed-in person is."""
    other = fp.fingerprint("a completely different text about something else entirely, long enough to shingle " * 5)
    rec = record(fingerprint=other)
    assert publish(o.as_user(ALICE), rec).status_code == 201
    stored = o.as_user(BOB).get(f"/api/cache/records/{VERSION}/{rec['text_hash']}").json()
    assert stored["fingerprint"] == other
    # A record without a fingerprint is fine too; it is found by id, not by text similarity.
    bare = record(text="no fingerprint here. " * 30, fingerprint=None)
    assert publish(o.as_user(ALICE), bare).status_code == 201


def test_unknown_fields_are_dropped_and_ids_are_normalized(o):
    rec = record(ids={"doi": "https://doi.org/10.1000/ABC", "arxiv": "arXiv:2401.00001v2", "zotero": "AAAA1111",
                      "file_sha256": "deadbeef", "url": "https://x.example/p.pdf"})
    rec["notes"] = "personal notes that must not be stored"
    rec["reading"] = {"status": "read"}
    assert publish(o.as_user(ALICE), rec).status_code == 201
    got = o.as_user(BOB).get(f"/api/cache/records/{VERSION}/{rec['text_hash']}").json()
    assert "notes" not in got and "reading" not in got
    assert set(got["meta"]["source_ids"]) <= {"doi", "arxiv", "openalex", "s2"}
    assert got["meta"]["source_ids"] == {"doi": "10.1000/abc", "arxiv": "2401.00001"}


# Candidates -----------------------------------------------------------------------------------

def candidates(c, **params):
    params.setdefault("card_version", VERSION)
    return c.get("/api/cache/candidates", params=params).json()["entries"]


def test_candidates_by_work_id_card_version_and_limit(o):
    for i, ids in enumerate(({"arxiv": "2401.00001"}, {"doi": "10.1000/xyz"}, {"openalex": "W123"}, {"s2": "abc123"})):
        assert publish(o.as_user(ALICE), record(text=f"text number {i} about reliance. " * 30, ids=ids, title=f"Paper {i} on assistants and trust")).status_code == 201
    assert publish(o.as_user(ALICE), record(text="old prompt. " * 30, version="card-old999", ids={"arxiv": "2401.00001"})).status_code == 201
    c = o.as_user(BOB)
    assert [e["meta"]["source_ids"] for e in candidates(c, arxiv="2401.00001")] == [{"arxiv": "2401.00001"}]
    assert [e["meta"]["source_ids"] for e in candidates(c, doi="10.1000/xyz")] == [{"doi": "10.1000/xyz"}]
    assert len(candidates(c, openalex="W123")) == 1 and len(candidates(c, s2="abc123")) == 1
    assert len(candidates(c, arxiv="2401.00001", doi="10.1000/xyz")) == 2
    assert candidates(c, arxiv="2401.00001", card_version="card-old999")[0]["card_version"] == "card-old999"
    assert candidates(c, arxiv="9999.99999") == []
    assert len(candidates(c, arxiv="2401.00001", doi="10.1000/xyz", limit=1)) == 1
    assert all("card" not in e and "abstract" not in e["meta"] for e in candidates(c, arxiv="2401.00001"))
    assert o.as_user(BOB).get("/api/cache/candidates").status_code == 400
    assert o.as_user(BOB).get("/api/cache/candidates?card_version=x&year=abc").status_code == 400


def test_candidates_by_title_and_authors_when_no_id_is_shared(o):
    title = "Trust Calibration in Code Assistants: Evidence from Professional Developers"
    assert publish(o.as_user(ALICE), record(text="journal text one. " * 40, title=title, ids={"doi": "10.1000/j1"})).status_code == 201
    assert publish(o.as_user(ALICE), record(text="other topic. " * 40, title="Latency Budgets for Completion Engines", ids={"s2": "zzz"})).status_code == 201
    c = o.as_user(BOB)
    found = candidates(c, title="Trust Calibration in Code Assistants: Evidence from Professional Developer", author=AUTHORS, year=2024)
    assert [e["meta"]["title"] for e in found] == [title]
    assert candidates(c, title="Latency Budgets for Completion Engines", year=2024)[0]["meta"]["source_ids"] == {"s2": "zzz"}
    assert candidates(c, title="Quantum Annealing for Compiler Scheduling") == []


def test_lsh_finds_a_pair_at_jaccard_085_and_misses_an_unrelated_one(o):
    stored, query = pair_with_jaccard(0.85, seed=1)
    unrelated, _ = pair_with_jaccard(0.2, seed=2)
    assert abs(fp.jaccard(stored, query) - 0.85) < 0.1
    assert publish(o.as_user(ALICE), record(text="stored text. " * 30, ids={}, title="No Match Here For Titles", fingerprint=stored)).status_code == 201
    assert publish(o.as_user(ALICE), record(text="unrelated text. " * 30, ids={}, title="Something Else Entirely Different", fingerprint=unrelated)).status_code == 201
    entries = o.srv.cache.candidates(VERSION, {}, query, None, [], None, 0.8)
    assert [e["text_hash"] for e in entries] == [sha256_text("stored text. " * 30)]
    over_http = o.as_user(BOB).get("/api/cache/candidates", params={"card_version": VERSION, "fp": query["signature"], "fp_kind": query["kind"]})
    assert len(over_http.json()["entries"]) == 1
    assert candidates(o.as_user(BOB), fp=query["signature"], fp_kind="another-kind") == [], "a fingerprint of another kind is ignored"


def test_lsh_false_negative_bound():
    """The probability that two texts of Jaccard j share a band, for 32 bands of 4 rows, and the rate measured
    over many pairs (docs/agents/kb/paper-cache.md quotes the same numbers)."""
    assert fp.BANDS * fp.ROWS == fp.PERMUTATIONS
    p = fp.lsh_probability
    assert 1 - p(0.8) < 1e-7 and 1 - p(0.7) < 3e-4 and 1 - p(0.6) < 0.02 and 0.86 < p(0.5) < 0.88
    for j, floor in ((0.85, 1.0), (0.7, 0.97)):
        caught = 0
        for seed in range(60):
            a, b = pair_with_jaccard(j, n=200, seed=100 + seed)
            caught += bool(set(fp.bands(a)) & set(fp.bands(b)))
        assert caught / 60 >= floor, (j, caught)


def test_title_bands_meet_for_near_titles_and_not_for_unrelated_ones():
    a = fp.title_bands("Trust Calibration in Code Assistants")
    assert set(a) & set(fp.title_bands("Trust Calibration in Code Assistants: A Field Study"))
    assert not set(a) & set(fp.title_bands("Latency Budgets for Completion Engines"))
    assert fp.title_bands("Hi") == [] and fp.title_bands(None) == []


# Scale ----------------------------------------------------------------------------------------

def bulk_insert(o, n: int, seed: int = 7) -> None:
    rng = random.Random(seed)
    vocab = [f"w{i:04d}x" for i in range(4000)]
    entries, index = [], []
    for i in range(n):
        th = sha256_text(f"bulk text {i}")
        key = pc.key_digest(th, VERSION)
        sig = {"kind": fp.KIND, "signature": base64.b64encode(struct.pack(f">{fp.PERMUTATIONS}I", *[rng.getrandbits(32) for _ in range(fp.PERMUTATIONS)])).decode()}
        meta = {"source_ids": {"doi": f"10.9999/bulk.{i}"}, "title": " ".join(rng.choice(vocab) for _ in range(8)), "authors": [f"Author {i}"],
                "year": 2000 + i % 25, "venue": None, "abstract": None, "arxiv_version": None, "text_source": None}
        entries.append({"key": key, "text_hash": th, "card_version": VERSION, "model": "m", "effort": "high", "producer": ALICE,
                        "cost_usd": 0.1, "created_at": now_utc(), "fingerprint": json.dumps(sig), "meta": json.dumps(meta),
                        "card": "{}", "card_bytes": 2})
        index += CS._index_rows(key, meta, sig)
    with o.db.tx() as con:      # one transaction; Postgres takes the rows through COPY, which is far faster than INSERT
        if o.db.dialect == "postgresql":
            # The foreign key is dropped for the load and added back (and checked in one pass) before the commit.
            fk = "cache_index_key_fkey"
            con.exec_driver_sql(f"ALTER TABLE cache_index DROP CONSTRAINT {fk}")
            with con.connection.driver_connection.cursor() as cur:
                for table, rows in ((D.cache_entries, entries), (D.cache_index, index)):
                    cols = [c.name for c in table.columns]
                    with cur.copy(f"COPY {table.name} ({', '.join(cols)}) FROM STDIN") as copy:
                        for r in rows:
                            copy.write_row([r.get(c) for c in cols])
            con.exec_driver_sql(f"ALTER TABLE cache_index ADD CONSTRAINT {fk} FOREIGN KEY (key) "
                                "REFERENCES cache_entries (key) ON DELETE CASCADE")
        else:
            for i in range(0, len(entries), 2000):
                con.execute(D.cache_entries.insert(), entries[i:i + 2000])
            for i in range(0, len(index), 20000):
                con.execute(D.cache_index.insert(), index[i:i + 20000])


def test_a_search_over_ten_thousand_records_reads_a_bounded_number_of_rows(o):
    stored, query = pair_with_jaccard(0.85, seed=3)
    planted = record(text="the planted text. " * 30, ids={"doi": "10.1000/planted"}, title="A Planted Paper On Quiet Reliance", fingerprint=stored)
    assert publish(o.as_user(ALICE), planted).status_code == 201
    bulk_insert(o, 10_000)
    assert count(o, D.cache_entries) == 10_001
    statements = []

    def spy(con, cur, st, params, ctx, many):
        statements.append((st, params))
    sa.event.listen(o.db.engine, "before_cursor_execute", spy)
    entries, trace = o.srv.cache.candidates_traced(VERSION, {}, query, None, [], None, 0.8)
    assert [e["key"] for e in entries] == [planted["key"]], "LSH finds the 0.85 pair among 10,000 records"
    assert trace.statements <= 3 and trace.rows <= CS.ENTRY_CAP + 2 * CS.BAND_CAP + CS.ID_CAP
    assert trace.rows < 20, trace.steps       # random signatures collide on no band: only the planted record is read
    assert sum(n for what, n in trace.steps if what == "entries") == 1
    by_id, t2 = o.srv.cache.candidates_traced(VERSION, {"doi": "10.9999/bulk.4242"}, None, None, [], None, 0.8)
    assert [e["meta"]["source_ids"] for e in by_id] == [{"doi": "10.9999/bulk.4242"}] and t2.statements == 2 and t2.rows == 2
    by_title, t3 = o.srv.cache.candidates_traced(VERSION, {}, None, "A Planted Paper On Quiet Reliance", [], None, 0.8)
    assert [e["key"] for e in by_title] == [planted["key"]] and t3.rows <= CS.ENTRY_CAP + CS.BAND_CAP
    sa.event.remove(o.db.engine, "before_cursor_execute", spy)
    if o.db.dialect == "sqlite":
        with o.db.read() as con:
            for st, params in list(statements):
                if "cache_index" not in st:
                    continue
                plan = " | ".join(r[3] for r in con.exec_driver_sql("EXPLAIN QUERY PLAN " + st, params))
                assert "SCAN cache_index" not in plan and "SCAN I" not in plan, plan
                assert "ix_cache_index_lookup" in plan or "sqlite_autoindex_cache_index" in plan, plan


# What a lookup leaves behind --------------------------------------------------------------------

def table_dump(o) -> dict[str, list]:
    out = {}
    with o.db.read() as con:
        for name, table in D.metadata.tables.items():
            order = [c for c in table.primary_key.columns]
            rows = con.execute(sa.select(table).order_by(*order)).all()
            out[name] = [list(map(str, r)) for r in rows]
    return out


def test_a_lookup_leaves_only_a_per_day_count(o, caplog):
    rec = record(ids={"doi": "10.1000/needle-doi"})
    assert publish(o.as_user(ALICE), rec).status_code == 201
    ghost = sha256_text("a text nobody published, the needle")
    before = table_dump(o)
    caplog.set_level(logging.DEBUG)
    bob = o.as_user(BOB)
    assert bob.get(f"/api/cache/records/{VERSION}/{rec['text_hash']}").status_code == 200
    assert bob.get(f"/api/cache/records/{VERSION}/{ghost}").status_code == 404
    assert candidates(bob, doi="10.1000/ghost-needle-doi", title="Needle Title Nobody Has Published", author=["Needle Author"])  == []
    assert bob.get("/api/cache/stats").status_code == 200
    after = table_dump(o)
    changed = {t for t in after if after[t] != before[t]}
    assert changed == {"cache_daily", "tokens"}, "a lookup writes a count, and the token's last-used time as any request does"
    token_before = {r[0]: r for r in before["tokens"]}
    for row in after["tokens"]:     # only last_used_at moves
        old = token_before[row[0]]
        assert [x for x, y in zip(row, old) if x != y] in ([], [row[-2]]) or row[:9] == old[:9]
    daily = {r[1]: int(r[2]) for r in after["cache_daily"]}
    assert daily["exact_lookups"] == 2 and daily["exact_hits"] == 1 and daily["candidate_lookups"] == 1
    everything = json.dumps([row for t in after for row in after[t] if row not in before[t]])
    for needle in (BOB, ghost, "ghost-needle-doi", "Needle Title", "Needle Author", "testclient", "127.0.0.1"):
        assert needle not in everything, needle
    # The test client logs its own requests (httpx); everything else is the server's side.
    log_text = "\n".join(r.getMessage() for r in caplog.records if not r.name.startswith(("httpx", "asyncio")))
    for needle in (BOB, ghost, "ghost-needle-doi", "Needle Title", "testclient", "acadus_pat_", rec["text_hash"]):
        assert needle not in log_text, needle
    assert not any(a["action"].startswith("cache") for a in o.admin.list_audit())


def test_stats_report_records_bytes_and_the_last_days_of_counts(o):
    assert publish(o.as_user(ALICE), record()).status_code == 201
    o.as_user(BOB).get(f"/api/cache/records/{VERSION}/{sha256_text('x')}")
    s = o.as_user(BOB).get("/api/cache/stats").json()
    day = now_utc()[:10]
    assert s["records"] == 1 and s["bytes"] > 0 and s["newest"]
    assert s["lookups_by_day"][day]["exact_lookups"] == 1 and s["lookups_by_day"][day]["published"] == 1
    assert set(json.dumps(s)) and BOB not in json.dumps(s) and ALICE not in json.dumps(s)


def test_prune_removes_old_records_and_their_index_rows(o):
    rec = record(ids={"doi": "10.1000/old"})
    assert publish(o.as_user(ALICE), rec).status_code == 201
    assert publish(o.as_user(ALICE), record(text="fresh text. " * 30, ids={"doi": "10.1000/new"})).status_code == 201
    with o.db.tx() as con:
        con.execute(D.cache_entries.update().where(D.cache_entries.c.key == rec["key"]).values(created_at="2020-01-01T00:00:00Z"))
    assert o.srv.cache.prune(30) == 1
    assert count(o, D.cache_entries) == 1
    with o.db.read() as con:
        assert con.execute(sa.select(sa.func.count()).select_from(D.cache_index).where(D.cache_index.c.value == "10.1000/old")).scalar() == 0
        assert con.execute(sa.select(sa.func.count()).select_from(D.cache_index).where(D.cache_index.c.value == "10.1000/new")).scalar() == 1


# The ledger -----------------------------------------------------------------------------------

@pytest.fixture
def ledgered(o):
    o.admin.add_grant("test", "hall", "user", ALICE, "maintainer")
    o.admin.add_grant("test", "hall", "user", BOB, "contributor")
    o.admin.add_grant("test", "ml4se", "user", CAROL, "maintainer")
    hall, ml = o.admin.get_kb("hall"), o.admin.get_kb("ml4se")
    S = o.srv.cache
    S.record_event(ALICE, "paid", hall, cost_usd=0.30, model="claude-sonnet-5-5", paper_id="p1")
    S.record_event(BOB, "paid", hall, cost_usd=0.20, model="claude-sonnet-5-5", paper_id="p2")
    S.record_event(BOB, "reused", hall, saving_usd=0.30, paper_id="p3")
    S.record_event(CAROL, "paid", ml, cost_usd=0.40)
    S.record_event(CAROL, "reused", ml, saving_usd=0.20)
    S.record_event(CAROL, "retained", ml, saving_usd=0.05)
    S.record_event(DAVE, "paid", None, cost_usd=0.10)      # published from a laptop
    return o


def ledger(c, **params):
    r = c.get("/api/ledger", params=params)
    assert r.status_code == 200, r.text
    return r.json()


def test_a_person_sees_only_their_own_rows(ledgered):
    d = ledger(ledgered.as_user(DAVE))
    assert d["scope"] == "own" and [r["key"] for r in d["rows"]] == [DAVE]
    assert d["rows"][0]["cards_paid"] == 1 and d["rows"][0]["card_usd"] == 0.1 and d["mine"] == d["total"]
    assert ledger(ledgered.as_user(DAVE), by="kb")["rows"][0]["key"] == "(a laptop)"
    assert ledgered.as_user(DAVE).get("/api/ledger", params={"by": "nope"}).status_code == 400


def test_a_contributor_sees_their_own_rows_in_a_kb_not_everyone_elses(ledgered):
    d = ledger(ledgered.as_user(BOB))
    assert d["scope"] == "own" and [r["key"] for r in d["rows"]] == [BOB]
    row = d["rows"][0]
    assert (row["cards_paid"], row["card_usd"], row["cards_reused"], row["saved_usd"]) == (1, 0.2, 1, 0.3)


def test_a_maintainer_sees_their_kbs_and_nothing_of_other_kbs(ledgered):
    d = ledger(ledgered.as_user(ALICE))
    assert d["scope"] == "maintained"
    assert sorted(r["key"] for r in d["rows"]) == [ALICE, BOB], "hall: Alice's and Bob's rows; Carol's and Dave's stay hidden"
    assert d["total"]["cards_paid"] == 2 and d["total"]["saved_usd"] == 0.3 and d["mine"]["cards_paid"] == 1
    by_kb = ledger(ledgered.as_user(ALICE), by="kb")
    assert [r["key"] for r in by_kb["rows"]] == ["hall"]
    carol = ledger(ledgered.as_user(CAROL), by="kb")
    assert [r["key"] for r in carol["rows"]] == ["ml4se"] and carol["total"]["cards_retained"] == 1
    assert ledger(ledgered.as_user(CAROL), kb="hall")["rows"] == []


def test_an_admin_sees_everything_grouped_any_way(ledgered):
    root = ledgered.root()
    d = ledger(root)
    assert d["scope"] == "all" and sorted(r["key"] for r in d["rows"]) == [ALICE, BOB, CAROL, DAVE]
    assert d["total"]["cards_paid"] == 4 and d["total"]["card_usd"] == 1.0 and d["total"]["cards_reused"] == 2
    assert sorted(r["key"] for r in ledger(root, by="kb")["rows"]) == ["(a laptop)", "hall", "ml4se"]
    assert [r["key"] for r in ledger(root, by="day")["rows"]] == [now_utc()[:10]]
    assert [r["key"] for r in ledger(root, kb="ml4se")["rows"]] == [CAROL]
    assert ledger(root, days=1)["total"]["cards_paid"] == 4 and ledger(root, days=0)["total"]["cards_paid"] == 4


def test_ledger_rows_outlive_a_deleted_kb(ledgered):
    ledgered.admin.delete_kb("test", "ml4se")
    d = ledger(ledgered.root(), by="kb")
    assert "ml4se" in [r["key"] for r in d["rows"]]


def test_a_hosted_backend_publishes_as_its_actor_and_credits_them(o):
    kb = o.admin.get_kb("hall")
    backend = CS.DbCacheBackend(o.srv.cache, BOB, {"id": kb["id"], "slug": "hall"})
    rec = record()
    assert backend.publish(rec) is True and backend.publish(rec) is False
    assert backend.lookup_exact(rec["text_hash"], VERSION)["producer"] == BOB
    backend.report("paid", {"paper_id": "p1", "cost_usd": 0.31, "model": "m"})
    backend.report("reused", {"paper_id": "p2", "saving_usd": 0.31})
    d = ledger(o.root(), by="kb")
    assert d["rows"][0]["key"] == "hall" and d["rows"][0]["cards_paid"] == 1 and d["rows"][0]["saved_usd"] == 0.31
    nobody = CS.DbCacheBackend(o.srv.cache, None, None)
    with pytest.raises(pc.CacheError):
        nobody.publish(record(text="somebody else's text. " * 30))
    nobody.report("paid", {"cost_usd": 1})
    assert count(o, D.ledger) == 2
    with pytest.raises(pc.CacheError, match="refused"):
        backend.publish({"format": 1})


def test_deleting_a_user_keeps_what_they_paid_for_as_text(o):
    rec = record()
    assert publish(o.as_user(BOB), rec).status_code == 201
    o.admin.delete_user(None, "test", BOB)
    assert o.as_user(ALICE).get(f"/api/cache/records/{VERSION}/{rec['text_hash']}").json()["producer"] == BOB


def test_migration_three_creates_the_cache_and_ledger_tables(o):
    assert o.db.version() >= 3
    with o.db.read() as con:
        for t in ("cache_entries", "cache_index", "cache_daily", "ledger"):
            con.execute(sa.select(sa.func.count()).select_from(D.T[t])).scalar()
