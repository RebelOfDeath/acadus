"""The org scenario: one research organization on a real server process.

The test starts `acadus-kb serve server` as a subprocess in OIDC mode against
a local fake issuer, on a SQLite file and on Postgres, and builds an
organization shaped like a research group:

    research
    ├── se-research
    │   └── hall
    │       └── hall-copilot-study
    └── ml-research
        └── ml4se

alice is in `hall` and maintains the HALL knowledge base; bob is in `hall` and
`hall-copilot-study`; carol is in `ml4se`; dave is in `research` only; erin's
email is outside the allowed domain; root is the server admin. The hosted
knowledge bases are `research-commons` (everyone reads it, the research
division contributes, alice and carol maintain it), `hall`, `ml4se`,
`hall-copilot-study`, and alice's hosted personal `u-alice`. bob also keeps a
personal knowledge base on his laptop (a folder) that subscribes to `hall`
and `research-commons` with his personal access token.

Every model call, from server jobs, from Ask, and from bob's laptop, goes to
a scripted OpenAI-compatible endpoint on a local port. The hosted knowledge
bases run with `network.offline = true`, bob syncs with `--offline`, and the
test process sends any other request to a closed port, so nothing reaches a
real service.

The walk-through is one test per database, in numbered steps; each step's
docstring says what happens and what is checked."""
from __future__ import annotations

import contextlib
import io
import json
import re
import subprocess
import tarfile
import time

import pytest
from helpers import FakeModel
from orgscenario import (BOB_MODEL_KEY, EMAIL, ERIN, OIDC_SECRET, PAPERS, SERVER_MODEL_KEY, SPECS, V2_APPENDIX, ModelEndpoint,
                         ServerProcess, acadus_cmd, files_text, free_port, git_history, mcp, mcp_tool,
                         mcp_tools, pat_client, paper_pdf, run_job, server_env, server_toml, sign_in, upload)

sa = pytest.importorskip("sqlalchemy")
pytest.importorskip("psycopg")

from fake_oidc import FakeIssuer  # noqa: E402
from server_support import temp_db_url  # noqa: E402

from acadus_kb import tomledit  # noqa: E402
from acadus_kb.cli import main as cli_main  # noqa: E402
from acadus_kb.init import init  # noqa: E402
from acadus_kb.kb import KB, Store  # noqa: E402

ALICE, BOB, CAROL, DAVE, ROOT = (EMAIL[n] for n in ("alice", "bob", "carol", "dave", "root"))
GROUPS = [("research", None), ("se-research", "research"), ("hall", "se-research"), ("hall-copilot-study", "hall"),
          ("ml-research", "research"), ("ml4se", "ml-research")]
MEMBERS = [("hall", ALICE), ("hall", BOB), ("hall-copilot-study", BOB), ("ml4se", CAROL), ("research", DAVE)]
SHARED = {   # slug: (name, near-hit policy, grants)
    "research-commons": ("Research commons", "verify",
                         [("org", None, "reader"), ("group", "research", "contributor"), ("user", ALICE, "maintainer"),
                          ("user", CAROL, "maintainer")]),
    "hall": ("HALL", "ask", [("group", "hall", "contributor"), ("user", ALICE, "maintainer")]),
    "ml4se": ("ML4SE", "ask", [("group", "ml4se", "maintainer")]),
    "hall-copilot-study": ("HALL Copilot study", "ask",
                          [("group", "hall-copilot-study", "contributor"), ("group", "se-research", "reader")]),
}
# Personal state that must never reach anyone else. Each marker is unique in the whole scenario.
NOTE = {"alice-hall": "ALICE-HALL-NOTE-5821 the effect size looks inflated to me",
        "bob-hall": "BOB-HALL-NOTE-3307 ask Mira about the second company",
        "alice-personal": "ALICE-UALICE-NOTE-9154 draft for my thesis chapter",
        "bob-upstream": "BOB-UPSTREAM-NOTE-6613 compare with our student data",
        "bob-local": "BOB-LOCAL-NOTE-2290 my own doubts about the provenance logger"}
BOB_PRIORITY = {"upstream": 7313.25, "local": 6161.75}
ASK = {ALICE: "ALICE-ASK-4471", BOB: "BOB-ASK-8802"}
# Reading state no HTTP route can set (a priority, an old added_at), put in each person's overlay row so a leak is findable.
UNIQUE_READING = {ALICE: (4242.5, "1999-12-31"), BOB: (1313.5, "1998-11-30")}


# The world ---------------------------------------------------------------------------------------

class World:
    """Everything the scenario runs: the issuer, the model endpoint, the
    server process, people's browsers and tokens, and bob's laptop."""

    def __init__(self, tmp, db_url, db_kind, monkeypatch):
        self.tmp, self.db_url, self.db_kind, self.mp = tmp, db_url, db_kind, monkeypatch
        self.issuer = FakeIssuer(client_id="acadus-org", client_secret=OIDC_SECRET).start()
        self.model = FakeModel(SPECS, mapper=self.mapper)
        self.endpoint = ModelEndpoint(self.model).start()
        self.port = free_port()
        self.data = tmp / "server-data"
        self.imports = tmp / "imports"
        self.imports.mkdir()
        self.config = tmp / "server.toml"
        self.config.write_text(server_toml(self.data, db_url, self.port, self.issuer.issuer, self.endpoint.url, self.imports))
        self.server_log = tmp / "server.log"
        self.env = server_env(tmp)
        self.server = ServerProcess(self.config, self.port, self.env, self.server_log)
        self.base = self.server.base
        self.browser: dict = {}
        self.pat: dict = {}
        self.client: dict = {}
        self.pids: dict = {}
        self.map_answers: dict = {}
        self.pdfs = tmp / "pdfs"
        self.exports = tmp / "exports"

    def mapper(self, pack):
        return {"decisions": [{"key": e["key"], "matches": [
            {"object": o, "predicate": p, "confidence": 0.9, "reason": f"scripted: {p}"}
            for o, p in self.map_answers.get(e["key"], []) if any(x["object"] == o for x in e["candidates"])]}
            for e in pack["entries"]]}

    def close(self):
        self.endpoint.release()
        self.server.stop()
        self.endpoint.stop()
        self.issuer.stop()

    # People ------------------------------------------------------------------------------------
    def sign_in(self, who: str):
        b, r = sign_in(self.issuer, self.base, EMAIL[who])
        assert r.status_code == 200, (who, r.status_code, r.text[:500])
        assert b.get("/api/me").json()["email"] == EMAIL[who]
        self.browser[who] = b
        return b

    def mint(self, who: str, name: str = "cli", kb: str | None = None, read_only: bool = False) -> dict:
        r = self.browser[who].post("/api/tokens", json={"name": name, "kb": kb, "read_only": read_only})
        assert r.status_code == 201, r.text
        return r.json()

    def as_(self, who: str):
        """A client holding this person's personal access token, as the CLI or an agent would."""
        if who not in self.client:
            tok = self.mint(who)
            self.pat[who] = tok["token"]
            self.client[who] = pat_client(self.base, tok["token"])
        return self.client[who]

    def root_api(self, method: str, path: str, **kw):
        r = self.as_("root").request(method, path, **kw)
        assert r.status_code in (200, 201), (path, r.status_code, r.text)
        return r.json()


def kb_template(world: World, slug: str, name: str, near_hit: str):
    """A team's knowledge base as an admin would bring it: `acadus-kb init`
    with the team's settings, committed, imported with `from_folder`."""
    root = world.imports / slug
    init(root, name=name)
    cfg = root / "acadus-kb.toml"
    text = cfg.read_text()
    for section, key, value in (("network", "offline", True), ("promotion", "min_papers", 1), ("delta", "auto", False),
                                ("cache", "near_hit", near_hit)):
        text = tomledit.set_value(text, section, key, value)
    if slug == "research-commons":     # the division's KB reads HALL's in place, for whoever may read both
        text += f'\n[[upstreams]]\nname = "hall"\nurl = "{world.base}/kb/hall"\n'
    cfg.write_text(text)
    subprocess.run(["git", "-C", str(root), "add", "-A"], check=True)
    subprocess.run(["git", "-C", str(root), "-c", "user.email=root@jb.example", "-c", "user.name=root",
                    "commit", "-qm", f"Settings for {slug}"], check=True)
    return root


def build_org(world: World):
    """Step 0. root signs in through OIDC (an admin by `server.admins`),
    mints a token on the My tokens route, and builds the org over the admin
    API: the six groups, the memberships, the four shared knowledge bases
    (imported from folders that carry each team's settings), alice's hosted
    personal one, the grants, and an export remote (a local bare repository)
    for every shared knowledge base."""
    world.server.start()
    world.sign_in("root")
    for name, parent in GROUPS:
        world.root_api("POST", "/api/admin/groups", json={"name": name, "parent": parent})
    for group, email in MEMBERS:
        world.root_api("POST", f"/api/admin/groups/{group}/members", json={"email": email})
    world.exports.mkdir()
    for slug, (name, near, grants) in SHARED.items():
        src = kb_template(world, slug, name, near)
        world.root_api("POST", "/api/admin/kbs", json={"slug": slug, "name": name, "kind": "shared", "owner": ROOT,
                                                       "from_folder": str(src)})
        for ptype, principal, role in grants:
            world.root_api("POST", "/api/admin/grants", json={"kb": slug, "principal_type": ptype, "principal": principal,
                                                              "role": role})
        remote = world.exports / f"{slug}.git"
        subprocess.run(["git", "init", "-q", "--bare", str(remote)], check=True)
        world.root_api("PATCH", f"/api/admin/kbs/{slug}", json={"export_remote": remote.as_uri()})
    src = kb_template(world, "u-alice", "Alice's notes", "ask")
    world.root_api("POST", "/api/admin/kbs", json={"slug": "u-alice", "name": "Alice's notes", "kind": "personal",
                                                   "owner": ALICE, "from_folder": str(src)})


# Step 1 ------------------------------------------------------------------------------------------

def step1_sign_in(world: World):
    """alice, bob, carol, and dave sign in through the OIDC flow; each sees
    the knowledge bases their groups reach, with the role the nesting
    gives. erin's email is outside the allowed domain and is refused. carol
    is removed from `ml4se`: her next request to it is "not found", and her
    access returns when she is added back. bob leaves `hall-copilot-study`:
    his role there drops from contributor to reader (through the
    `se-research` grant), and comes back when he rejoins."""
    for who in ("alice", "bob", "carol", "dave"):
        world.sign_in(who)
    roles = {who: {k["slug"]: k["role"] for k in world.browser[who].get("/api/kbs").json()["kbs"]}
             for who in ("alice", "bob", "carol", "dave")}
    assert roles["alice"] == {"research-commons": "maintainer", "hall": "maintainer", "hall-copilot-study": "reader",
                              "u-alice": "owner"}
    assert roles["bob"] == {"research-commons": "contributor", "hall": "contributor", "hall-copilot-study": "contributor"}
    assert roles["carol"] == {"research-commons": "maintainer", "ml4se": "maintainer"}
    assert roles["dave"] == {"research-commons": "contributor"}
    erin, r = sign_in(world.issuer, world.base, ERIN)
    assert r.status_code == 403 and erin.get("/api/me").status_code == 401
    with world.browser["root"].get("/api/admin/users") as r:
        assert ERIN not in json.dumps(r.json()), "a refused sign-in creates no account"

    carol = world.as_("carol")
    assert carol.get("/kb/ml4se/api/papers").status_code == 200
    world.root_api("DELETE", f"/api/admin/groups/ml4se/members/{CAROL}")
    assert carol.get("/kb/ml4se/api/papers").status_code == 404
    assert world.browser["carol"].get("/kb/ml4se/api/papers").status_code == 404
    world.root_api("POST", "/api/admin/groups/ml4se/members", json={"email": CAROL})
    assert carol.get("/kb/ml4se/api/papers").status_code == 200

    bob = world.as_("bob")
    assert bob.get("/kb/hall-copilot-study/api/info").json()["role"] == "contributor"
    world.root_api("DELETE", f"/api/admin/groups/hall-copilot-study/members/{BOB}")
    assert bob.get("/kb/hall-copilot-study/api/info").json()["role"] == "reader"
    world.root_api("POST", "/api/admin/groups/hall-copilot-study/members", json={"email": BOB})
    assert bob.get("/kb/hall-copilot-study/api/info").json()["role"] == "contributor"


# Step 2 ------------------------------------------------------------------------------------------

def card_calls(world: World) -> int:
    return len(world.endpoint.calls("card", SERVER_MODEL_KEY))


def paper_ids(client, slug: str) -> dict[str, str]:
    """title -> paper id, from the Papers route."""
    rows = client.get(f"/kb/{slug}/api/papers").json()
    assert isinstance(rows, list), rows
    return {p["title"]: p["id"] for p in rows if p.get("layer", "local") == "local"}


def step2_alice_cards_hall(world: World):
    """alice drops three PDFs on `hall` from her browser (trust calibration,
    reviews of generated pull requests, retrieval-augmented completion) and
    starts a sync. The server-run job cards each paper once on the server's
    key, commits, pushes to the export remote, and publishes every card to
    the paper cache with alice as the producer."""
    alice = world.browser["alice"]
    world.pdfs.mkdir()
    for key in ("trust", "review", "retrieval"):
        upload(alice, "hall", paper_pdf(world.pdfs, key))
    before = card_calls(world)
    job = run_job(alice, "hall", "sync")
    assert card_calls(world) - before == 3
    assert job["committed"] and job["export_status"] == "pushed", job
    ids = paper_ids(alice, "hall")
    assert set(ids) == {PAPERS[k]["title"] for k in ("trust", "review", "retrieval")}
    world.pids["hall"] = {k: ids[PAPERS[k]["title"]] for k in ("trust", "review", "retrieval")}
    stats = alice.get("/api/cache/stats").json()
    assert stats["records"] == 3, stats
    ledger = alice.get("/api/ledger", params={"by": "user"}).json()
    [mine] = [r for r in ledger["rows"] if r["key"] == ALICE]
    assert mine["cards_paid"] == 3 and mine["cards_reused"] == 0, ledger


# Step 3 ------------------------------------------------------------------------------------------

def card_stage(client, slug: str, pid: str) -> dict:
    return client.get(f"/kb/{slug}/api/get/{pid}").json()["frontmatter"]["extraction"]["stages"]["card"]


def add_items(client, slug: str, pdfs: list) -> dict:
    items = [upload(client, slug, p) for p in pdfs]
    return run_job(client, slug, "add", {"items": items})


def step3_carol_reuses_alices_card(world: World):
    """carol adds the retrieval-augmented completion paper to `ml4se` (the
    same PDF alice dropped on `hall`). The job finds the card in the cache by
    the text's hash and writes it with no model call. The card stage record
    names alice as the card's producer, and carol's ledger rows show the
    reuse and what it saved."""
    carol = world.browser["carol"]
    before = card_calls(world)
    add_items(carol, "ml4se", [world.pdfs / "retrieval.pdf"])
    assert card_calls(world) == before, "an exact cache hit costs no card call"
    [pid] = paper_ids(carol, "ml4se").values()
    world.pids["ml4se"] = {"retrieval": pid}
    reused = card_stage(carol, "ml4se", pid)["reused"]
    assert reused["kind"] == "exact" and reused["from"] == ALICE and reused["saving_usd"] > 0, reused
    rows = carol.get("/api/ledger", params={"by": "user"}).json()["rows"]
    [mine] = [r for r in rows if r["key"] == CAROL]
    assert mine["cards_reused"] == 1 and mine["cards_paid"] == 0 and mine["saved_usd"] == reused["saving_usd"], rows


# Step 4 ------------------------------------------------------------------------------------------

def near_hits(client, slug: str, pid: str) -> dict:
    r = client.get(f"/kb/{slug}/api/near-hits/{pid}")
    assert r.status_code == 200, r.text
    return r.json()


def open_proposals(client, slug: str, kind: str | None = None) -> list[dict]:
    rows = client.get(f"/kb/{slug}/api/proposals").json()["open"]
    return [p for p in rows if kind is None or p["kind"] == kind]


def step4_near_hits(world: World):
    """dave (a contributor on `research-commons`, whose policy is `verify`)
    adds the arXiv v2 of alice's trust calibration paper, which adds a
    replication appendix. The cache finds alice's v1 card as an
    `arxiv-version` near hit; every quote survives in the v2 text, so the
    card is reused with no model call. dave then adds the journal version of
    the pull-request paper, which has a publisher DOI and no arXiv stamp: a
    `preprint-published` near hit that shares no work id, so `verify` files a
    `reuse-card` proposal and the paper waits, uncarded. dave, a
    contributor, cannot decide it; carol, a maintainer, reuses the card from
    the near-hit route, still with no model call. The ledger shows dave his
    own rows and carol hers plus every row of the KBs she maintains. bob adds
    the same v2 to `hall-copilot-study`, whose policy is `ask`: a proposal
    there too, with both arXiv versions shown."""
    dave = world.browser["dave"]
    v2 = paper_pdf(world.pdfs, "trust", version=2, extra=V2_APPENDIX, name="trust-v2")
    journal = paper_pdf(world.pdfs, "review", arxiv=False, doi="10.1145/3700001.3700042", name="review-journal")
    before = card_calls(world)
    add_items(dave, "research-commons", [v2])
    assert card_calls(world) == before
    ids = paper_ids(dave, "research-commons")
    pid = ids[PAPERS["trust"]["title"]]
    reused = card_stage(dave, "research-commons", pid)["reused"]
    assert reused["kind"] == "near" and reused["relation"] == "arxiv-version" and reused["survival"] == 1.0, reused
    assert reused["from"] == ALICE

    add_items(dave, "research-commons", [journal])
    assert card_calls(world) == before, "an undecided near hit is not carded"
    ids = paper_ids(dave, "research-commons")
    jid = next(i for t, i in ids.items() if t == PAPERS["review"]["title"])
    world.pids["research-commons"] = {"trust": pid, "review": jid}
    hits = near_hits(dave, "research-commons", jid)
    [hit] = hits["hits"]
    assert hit["relation"] == "preprint-published" and hit["quotes_found"] == hit["quotes_total"] == 3 and hit["survival"] == 1.0, hit
    assert [p["kind"] for p in open_proposals(dave, "research-commons")] == ["reuse-card"]
    assert dave.post(f"/kb/research-commons/api/near-hits/{jid}", json={"key": hit["key"], "choice": "reuse"}).status_code == 403
    carol = world.browser["carol"]
    r = carol.post(f"/kb/research-commons/api/near-hits/{jid}", json={"key": hit["key"], "choice": "reuse"})
    assert r.status_code == 200, r.text
    assert card_calls(world) == before
    reused = card_stage(carol, "research-commons", jid)["reused"]
    assert reused["kind"] == "near" and reused["from"] == ALICE and reused["approved"], reused
    assert open_proposals(dave, "research-commons") == []
    mine = {r["key"]: r for r in dave.get("/api/ledger", params={"by": "user"}).json()["rows"]}
    assert set(mine) == {DAVE} and mine[DAVE]["cards_reused"] == 1, "dave sees his own rows only"
    seen = {r["key"]: r for r in carol.get("/api/ledger", params={"by": "user"}).json()["rows"]}
    assert set(seen) == {CAROL, DAVE}, "carol sees her rows and every row of the KBs she maintains, none of hall's"
    assert seen[CAROL]["cards_reused"] == 2

    bob = world.browser["bob"]
    add_items(bob, "hall-copilot-study", [v2])
    assert card_calls(world) == before
    [sid] = paper_ids(bob, "hall-copilot-study").values()
    [hit] = near_hits(bob, "hall-copilot-study", sid)["hits"]
    assert hit["relation"] == "arxiv-version" and hit["versions"] == {"cached": "v1", "local": "v2"} and hit["decision"] == "ask", hit
    assert [p["kind"] for p in open_proposals(bob, "hall-copilot-study")] == ["reuse-card"]


# Step 5 ------------------------------------------------------------------------------------------

def bob(world: World, *argv) -> dict:
    """`acadus-kb ...` on bob's laptop: the CLI in this process, the last JSON line it prints."""
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = cli_main(["-q", "--kb", str(world.laptop), *argv])
    lines = out.getvalue().strip().splitlines()
    assert lines, f"`{' '.join(argv)}` printed nothing"
    res = json.loads(lines[-1])
    res["_exit"] = code
    return res


def build_laptop(world: World):
    """bob's personal knowledge base: a folder with `acadus-kb init`, his
    model endpoint and key, and two `[[upstreams]]` that name the server's
    `hall` and `research-commons` and the variable that holds his token."""
    root = world.tmp / "bob-laptop"
    init(root, name="Bob's papers")
    cfg = root / "acadus-kb.toml"
    text = cfg.read_text()
    for section, key, value in (("provider", "kind", "openai-compatible"), ("provider", "base_url", world.endpoint.url),
                                ("provider", "api_key_env", "BOB_MODEL_KEY"), ("provider", "retry_backoff_s", 0),
                                ("promotion", "min_papers", 1), ("delta", "auto", False), ("mappings", "auto", False)):
        text = tomledit.set_value(text, section, key, value)
    for slug in ("hall", "research-commons"):
        text += f'\n[[upstreams]]\nname = "{slug}"\nurl = "{world.base}/kb/{slug}"\ntoken_env = "BOB_PAT"\n'
    cfg.write_text(text)
    for k, v in (("user.email", BOB), ("user.name", "Bob")):
        subprocess.run(["git", "-C", str(root), "config", k, v], check=True)
    world.laptop_token = world.mint("bob", "laptop")
    world.mp.setenv("BOB_PAT", world.laptop_token["token"])
    world.mp.setenv("BOB_MODEL_KEY", BOB_MODEL_KEY)
    world.laptop = root


def git_commit(root, message: str):
    subprocess.run(["git", "-C", str(root), "add", "-A"], check=True)
    subprocess.run(["git", "-C", str(root), "commit", "-qm", message], check=True)


def step5_bob_on_his_laptop(world: World):
    """bob cards two papers of his own on his laptop (a pair-programming bot
    study that introduces "Trustworthy collaboration", and a prompt provenance
    paper), with his own key. He pulls `hall` and `research-commons` with his
    token, marks two `hall` papers read (one with a priority), sets a local
    paper to `reading`, and writes notes: in his overlay on an upstream paper
    and in the `## Notes` of a local one. `mappings suggest hall` writes the
    lexical exactMatch for "Human-AI interaction" and, from one scripted map
    call, files a closeMatch from "Trustworthy collaboration" to `hall`'s "Trust
    calibration" as a `map-concept` proposal, which bob approves. A search
    for "trustworthy collaboration" then finds `hall`'s concept through that
    mapping (`via_mapping`), and a question asked through the harness reads
    a local record and an upstream one in the same answer."""
    world.as_("bob")
    build_laptop(world)
    for key in ("pairing", "provenance"):
        paper_pdf(world.laptop / "inbox", key)
    res = bob(world, "sync", "--offline")     # the laptop reaches the org server only; no metadata services in a test
    assert res["status"] == "success", res
    assert len(world.endpoint.calls("card", BOB_MODEL_KEY)) == 2
    git_commit(world.laptop, "My first papers")
    res = bob(world, "pull")
    assert res["status"] == "success" and {u["name"]: u["status"] for u in res["upstreams"]} == \
        {"hall": "pulled", "research-commons": "pulled"}, res

    hall = world.pids["hall"]
    bob(world, "mark", hall["trust"], "read", "--layer", "hall", "--priority", str(BOB_PRIORITY["upstream"]))
    bob(world, "mark", hall["review"], "read", "--layer", "hall")
    local = {fm["title"]: fm["paper_id"] for _, fm, _ in Store(KB(world.laptop)).papers()}
    world.pids["laptop"] = mine = {k: local[PAPERS[k]["title"]] for k in ("pairing", "provenance")}
    bob(world, "mark", mine["provenance"], "reading", "--priority", str(BOB_PRIORITY["local"]))
    notes = world.laptop / "overlay" / "notes" / "hall" / f"{hall['trust']}.md"
    notes.parent.mkdir(parents=True, exist_ok=True)
    notes.write_text(NOTE["bob-upstream"] + "\n")
    paper = world.laptop / Store(KB(world.laptop)).paper_rel(mine["provenance"])
    text = paper.read_text()
    assert "\n## Notes\n" in text
    paper.write_text(text.replace("\n## Notes\n", f"\n## Notes\n\n{NOTE['bob-local']}\n", 1))
    git_commit(world.laptop, "My reading and notes")
    got = bob(world, "get", hall["trust"], "--layer", "hall")
    assert got["personal_notes"].strip() == NOTE["bob-upstream"] and got["frontmatter"]["reading"]["status"] == "read", got
    assert got["frontmatter"]["reading"]["priority"] == BOB_PRIORITY["upstream"]
    assert NOTE["bob-local"] in bob(world, "get", mine["provenance"])["markdown"]

    world.map_answers = {"trustworthy-collaboration": [("trust-calibration", "skos:closeMatch")]}
    before = len(world.endpoint.calls("map", BOB_MODEL_KEY))
    res = bob(world, "mappings", "suggest", "hall")
    assert res["status"] == "success", res
    assert len(world.endpoint.calls("map", BOB_MODEL_KEY)) - before >= 1
    rows = json.loads((world.laptop / "registry" / "mappings" / "hall.json").read_text())
    assert {(r["subject_id"], r["predicate_id"], r["object_id"]) for r in rows} >= {
        ("human-ai-interaction", "skos:exactMatch", "human-ai-interaction")}, rows
    [prop] = [p for p in bob(world, "proposals", "list")["proposals"] if p["kind"] == "map-concept"]
    assert bob(world, "proposals", "approve", prop["id"])["status"] == "success"
    rows = json.loads((world.laptop / "registry" / "mappings" / "hall.json").read_text())
    assert ("trustworthy-collaboration", "skos:closeMatch", "trust-calibration") in \
        {(r["subject_id"], r["predicate_id"], r["object_id"]) for r in rows}

    found = bob(world, "search", "trustworthy collaboration")["results"]
    by_layer = {(r["layer"], r["id"]): r for r in found}
    assert ("local", "trustworthy-collaboration") in by_layer, found
    via = by_layer[("hall", "trust-calibration")]["via_mapping"]
    assert via["predicate_id"] == "skos:closeMatch" and via["subject_id"] == "trustworthy-collaboration", via

    def answer(body):
        results = [m["content"] for m in body["messages"] if m["role"] == "tool"]
        assert any('"layer": "hall"' in r for r in results) and any('"layer": "local"' in r for r in results), results
        return {"text": "Trustworthy collaboration (your pairing study) is a close match of HALL's trust calibration."}
    world.endpoint.chat_script[:] = [
        {"tool_calls": [{"name": "search", "arguments": {"query": "trustworthy collaboration", "layer": "all"}}]},
        {"tool_calls": [{"name": "get", "arguments": {"id": hall["trust"], "layer": "hall"}},
                        {"name": "get", "arguments": {"id": mine["pairing"], "layer": "local"}}]},
        answer]
    res = bob(world, "ask", "How does trustworthy collaboration relate to trust calibration?", "--json")
    assert "close match" in res["answer"], res
    assert not world.endpoint.chat_script, "the harness used every scripted turn"


# Step 6 ------------------------------------------------------------------------------------------

def step6_bob_contributes(world: World):
    """bob sends his prompt provenance paper to `hall` without `--team-notes`,
    and its concept "Prompt provenance". As a contributor he cannot approve
    his own contribution (403). alice, a maintainer, approves the concept
    and then the paper from her browser on the Review route. The paper
    arrives with `contributed_by` set to bob, and none of bob's notes or
    reading state. bob's next pull writes the exactMatch mapping from his
    concept to the one `hall` accepted, with ManualMappingCuration and bob as
    the author. His own copy of the paper shows once in his search, with
    `also_in: hall`, and "Copy into my KB" brings alice's retrieval paper to
    his laptop with her card from the mirror and no model call."""
    mine = world.pids["laptop"]
    sent = bob(world, "contribute", "paper", mine["provenance"], "--to", "hall")
    assert sent["status"] == "success" and sent.get("proposal"), sent
    concept = bob(world, "contribute", "concept", "prompt-provenance", "--to", "hall")
    assert concept["status"] == "success" and concept.get("proposal"), concept
    world.contribution = {"paper": sent["proposal"], "concept": concept["proposal"]}

    kinds = {p["id"]: p["kind"] for p in open_proposals(world.browser["alice"], "hall")}
    assert kinds == {sent["proposal"]: "contribute-paper", concept["proposal"]: "contribute-concept"}, kinds
    for client in (world.as_("bob"), world.browser["bob"]):
        r = client.post(f"/kb/hall/api/proposals/{sent['proposal']}/approve", json={})
        assert r.status_code == 403, r.text
    alice = world.browser["alice"]
    for pid in (concept["proposal"], sent["proposal"]):
        r = alice.post(f"/kb/hall/api/proposals/{pid}/approve", json={"note": "Welcome to the HALL knowledge base."})
        assert r.status_code == 200 and r.json()["status"] == "success", r.text
    ids = paper_ids(alice, "hall")
    pid = ids[PAPERS["provenance"]["title"]]
    world.pids["hall"]["provenance"] = pid
    got = alice.get(f"/kb/hall/api/get/{pid}").json()
    assert got["frontmatter"]["contributed_by"] == BOB
    assert got["frontmatter"]["reading"]["status"] == "unread", "alice sees her own (empty) state, not bob's"
    assert NOTE["bob-local"] not in json.dumps(got) and str(BOB_PRIORITY["local"]) not in json.dumps(got)
    assert "prompt-provenance" in {c["slug"] for c in got["frontmatter"].get("concepts") or []}, got["frontmatter"]

    assert world.as_("bob").get("/kb/hall/api/contributions", params={"all": 1}).status_code == 403
    assert len(alice.get("/kb/hall/api/contributions", params={"all": 1}).json()["contributions"]) == 2
    res = bob(world, "pull", "hall")
    assert res["status"] == "success", res
    rows = json.loads((world.laptop / "registry" / "mappings" / "hall.json").read_text())
    [row] = [r for r in rows if r["subject_id"] == "prompt-provenance"]
    assert (row["predicate_id"], row["object_id"], row["mapping_justification"]) == \
        ("skos:exactMatch", "prompt-provenance", "semapv:ManualMappingCuration"), row
    assert BOB in row["author_id"], row
    found = bob(world, "search", "prompt provenance")["results"]
    [mine_row] = [r for r in found if r["id"] == mine["provenance"]]
    assert mine_row["layer"] == "local" and mine_row["also_in"] == [{"layer": "hall", "id": pid}], found
    assert not any(r["layer"] == "hall" and r["id"] == pid for r in found), "the twin shows once, from the local layer"

    # Copy into my KB: alice's card for the retrieval paper comes from the mirror, with the PDF bob has.
    before = len(world.endpoint.calls("card", BOB_MODEL_KEY))
    res = bob(world, "copy", f"hall:{world.pids['hall']['retrieval']}", "--pdf", str(world.pdfs / "retrieval.pdf"), "--offline")
    assert res["status"] == "success" and res["card"]["cache"]["reused"], res
    assert len(world.endpoint.calls("card", BOB_MODEL_KEY)) == before, "copy takes the card from the mirror"
    assert bob(world, "validate")["status"] == "success"
    status = {c["proposal"]: c["status"] for c in bob(world, "contributions", "--to", "hall")["contributions"]}
    assert status == {sent["proposal"]: "approved", concept["proposal"]: "approved"}, status


# Step 7 ------------------------------------------------------------------------------------------

def get_routes(world: World) -> list[str]:
    """Every GET route under /kb/{slug}/api/, read from the app the server
    builds (the same table the subprocess serves), with sample values."""
    from starlette.routing import Route
    from acadus_kb.server import config as C
    from acadus_kb.server.app import build_app
    cfg = C.from_dict({"server": {"data_dir": str(world.tmp / "route-table"), "admins": [ROOT]},
                       "auth": {"mode": "token", "token_env": "ORG_SCENARIO_ROUTE_TABLE"}}, base=world.tmp)
    world.mp.setenv("ORG_SCENARIO_ROUTE_TABLE", "route-table-token-0123456789")
    app = build_app(cfg)
    try:
        paths = [r.path for r in app.routes if isinstance(r, Route) and r.path.startswith("/kb/{slug}/api/")
                 and "GET" in (r.methods or ())]
    finally:
        app.state.server.worker.shutdown(timeout=5)
        app.state.server.db.dispose()
    return paths


def fill(path: str, slug: str, pid: str, job: int, concept: str) -> str:
    samples = {"slug": slug, "id": pid, "target": concept, "name": "app.js"}
    path = path.replace("/jobs/{id:int}", f"/jobs/{job}")
    return re.sub(r"\{(\w+)(:\w+)?\}", lambda m: samples.get(m.group(1), "1"), path)


def step7_personal_state_isolation(world: World):
    """alice marks the trust calibration paper in `hall` read from her
    browser and writes her own notes on it; bob marks the same paper skimmed
    through the MCP `mark` tool and writes his own notes through the API.
    For each of them, every GET route of the hosted API (read from the
    server's route table) shows their own state and never the other's: the
    record, the papers list, the queue, and the rest. The MCP tools `get`,
    `queue`, `mark`, and `sql` do the same, search finds neither note, and
    the snapshot carries no reading state and no notes."""
    pid = world.pids["hall"]["trust"]
    alice, bob_api = world.browser["alice"], world.as_("bob")
    assert alice.post("/kb/hall/api/mark", json={"paper_id": pid, "status": "read"}).status_code == 200
    assert alice.put(f"/kb/hall/api/notes/{pid}", json={"text": NOTE["alice-hall"]}).status_code == 200
    marked = mcp_tool(bob_api, "hall", "mark", {"paper_id": pid, "status": "skimmed"})
    assert marked["reading"]["status"] == "skimmed", marked
    assert bob_api.put(f"/kb/hall/api/notes/{pid}", json={"text": NOTE["bob-hall"]}).status_code == 200
    world.server_state = {ALICE: ("read", NOTE["alice-hall"]), BOB: ("skimmed", NOTE["bob-hall"])}
    from acadus_kb.server.db import DB
    from acadus_kb.server.overlay import DbOverlayBackend
    db = DB(world.db_url)
    try:
        with db.read() as con:
            kb_id = con.execute(sa.text("SELECT id FROM kbs WHERE slug = 'hall'")).scalar()
        for email, (priority, added) in UNIQUE_READING.items():
            DbOverlayBackend(db, kb_id).set_reading(email, world.pids["hall"]["review"], {
                "status": "reading", "added_at": added, "read_at": None, "priority": priority})
    finally:
        db.dispose()

    # Each asks a question through Ask on the server; the harness reads the paper with the asker's own state.
    world.ask_requests = {}
    for me, other in ((ALICE, BOB), (BOB, ALICE)):
        who = me.split("@")[0]
        mine, theirs = world.server_state[me][1], world.server_state[other][1]

        def answer(body, mine=mine, theirs=theirs):
            results = "".join(m["content"] for m in body["messages"] if m["role"] == "tool")
            assert mine in results and theirs not in results, "Ask's tools read the asker's overlay only"
            return {"text": "You noted something about the effect size."}
        world.endpoint.chat_script[:] = [{"tool_calls": [{"name": "get", "arguments": {"id": pid}}]}, answer]
        first = len(world.endpoint.requests)
        r = world.as_(who).post("/kb/hall/api/ask", json={"question": f"What did I note? {ASK[me]}"})
        assert r.status_code == 200, r.text
        end = time.time() + 30
        while time.time() < end and not world.as_(who).get("/kb/hall/api/asks").json():
            time.sleep(0.1)
        asks = world.as_(who).get("/kb/hall/api/asks").json()
        assert [a["question"] for a in asks] == [f"What did I note? {ASK[me]}"], asks
        assert not world.endpoint.chat_script and not world.endpoint.errors
        world.ask_requests[me] = (first, len(world.endpoint.requests))
        assert world.as_(other.split("@")[0]).get(f"/kb/hall/api/stream/{r.json()['id']}").status_code == 404

    jobs = alice.get("/kb/hall/api/jobs").json()["jobs"]
    routes = get_routes(world)
    assert len(routes) > 20, routes
    checked, statuses = 0, {}
    for me, other in ((ALICE, BOB), (BOB, ALICE)):
        who = me.split("@")[0]
        client = world.as_(who)
        for route in routes:
            path = fill(route, "hall", pid, jobs[-1]["id"], "trust-calibration")
            if path.endswith("/log") or path.endswith("/snapshot"):
                continue
            if "/api/x/" in path:      # an installed extension's route (ideation) on a KB that does not enable it
                assert client.get(path).status_code == 404, path
                continue
            r = client.get(path)
            for leak in (world.server_state[other][1], ASK[other], *map(str, UNIQUE_READING[other])):
                assert leak not in r.text, (me, path, leak)
            checked += 1
            statuses[r.status_code] = statuses.get(r.status_code, []) + [path]
        got = client.get(f"/kb/hall/api/get/{pid}").json()
        assert got["personal_notes"] == world.server_state[me][1]
        assert got["frontmatter"]["reading"]["status"] == world.server_state[me][0]
        papers = {p["id"]: p for p in client.get("/kb/hall/api/papers").json()}
        assert papers[pid]["reading"]["status"] == world.server_state[me][0]
        assert papers[world.pids["hall"]["review"]]["reading"]["priority"] == UNIQUE_READING[me][0]
        got = mcp_tool(client, "hall", "get", {"id": pid})
        assert got["personal_notes"] == world.server_state[me][1] and world.server_state[other][1] not in json.dumps(got)
        queue = mcp_tool(client, "hall", "queue", {})
        assert world.server_state[other][1] not in json.dumps(queue)
        assert pid not in {q["id"] for q in queue["queue"]} and world.pids["hall"]["retrieval"] in {q["id"] for q in queue["queue"]}
        rows = mcp_tool(client, "hall", "sql", {"query": "SELECT * FROM nodes"})
        text = json.dumps(rows)
        assert rows["rows"] and NOTE["alice-hall"] not in text and NOTE["bob-hall"] not in text
        for note in (NOTE["alice-hall"], NOTE["bob-hall"]):
            assert client.get("/kb/hall/api/search", params={"q": note.split()[0]}).json()["results"] == []
            assert mcp_tool(client, "hall", "search", {"query": note.split()[0]})["results"] == []
    assert checked > 40
    assert {p for k, v in statuses.items() if k != 200 for p in v} == {"/kb/hall/api/grants", f"/kb/hall/api/stream/{pid}"}, \
        "every other route answered, so its body was checked"
    snap = world.as_("bob").get("/kb/hall/api/snapshot")
    assert snap.status_code == 200
    with tarfile.open(fileobj=io.BytesIO(snap.content)) as t:
        body = "\n".join(t.extractfile(m).read().decode("utf-8", "replace") for m in t if m.isreg())
    assert NOTE["alice-hall"] not in body and NOTE["bob-hall"] not in body and "\nreading:" not in body

    # alice's hosted personal KB keeps her state in its files, as a laptop KB does, and nobody else reads it.
    before = card_calls(world)
    upload(alice, "u-alice", world.pdfs / "trust.pdf")
    run_job(alice, "u-alice", "sync")
    assert card_calls(world) == before
    [upid] = paper_ids(alice, "u-alice").values()
    world.pids["u-alice"] = {"trust": upid}
    assert alice.post("/kb/u-alice/api/mark", json={"paper_id": upid, "status": "reading"}).status_code == 200
    assert alice.put(f"/kb/u-alice/api/notes/{upid}", json={"text": NOTE["alice-personal"]}).status_code == 200
    got = world.as_("alice").get(f"/kb/u-alice/api/get/{upid}").json()
    assert NOTE["alice-personal"] in got["sections"]["Notes"] and got["frontmatter"]["reading"]["status"] == "reading", got
    for who in ("bob", "carol", "dave"):
        assert world.as_(who).get(f"/kb/u-alice/api/get/{upid}").status_code == 404
        assert world.as_(who).get("/kb/u-alice/api/snapshot").status_code == 404


# Step 8 ------------------------------------------------------------------------------------------

def step8_acl_changes(world: World):
    """root grants dave the reader role on `hall`: the page, the API, MCP,
    and the snapshot answer him. When the grant is removed, all four answer
    404 on his next request. A token root limits to `hall` cannot reach
    `ml4se`, a read-only token of alice reads but cannot mark, and a token
    alice revokes on My tokens fails on the next request."""
    dave = world.as_("dave")
    paths = ["/kb/hall/", "/kb/hall/api/papers", "/kb/hall/api/snapshot", f"/kb/hall/api/get/{world.pids['hall']['trust']}"]
    assert all(dave.get(p).status_code == 404 for p in paths)
    grant = world.root_api("POST", "/api/admin/grants", json={"kb": "hall", "principal_type": "user", "principal": DAVE,
                                                              "role": "reader"})
    assert all(dave.get(p).status_code == 200 for p in paths)
    assert "search" in mcp_tools(dave, "hall") and "propose" not in mcp_tools(dave, "hall")
    assert "hall" in {k["slug"] for k in world.browser["dave"].get("/api/kbs").json()["kbs"]}
    world.root_api("DELETE", f"/api/admin/grants/{grant['id']}")
    assert all(dave.get(p).status_code == 404 for p in paths), [(p, dave.get(p).status_code) for p in paths]
    assert world.browser["dave"].get("/kb/hall/").status_code == 404
    assert mcp(dave, "hall", "tools/list").status_code == 404
    assert "hall" not in {k["slug"] for k in world.browser["dave"].get("/api/kbs").json()["kbs"]}

    # research-commons subscribes to hall on the server: its hall layer follows each reader's role on hall.
    q = {"q": "trust calibration", "layer": "all"}
    layers = {r["layer"] for r in world.as_("alice").get("/kb/research-commons/api/search", params=q).json()["results"]}
    assert layers == {"local", "hall"}, layers
    res = dave.get("/kb/research-commons/api/search", params=q).json()
    assert {r["layer"] for r in res["results"]} == {"local"}, res
    assert all(world.pids["hall"]["review"] not in json.dumps(r) for r in res["results"])
    r = dave.get("/kb/research-commons/api/search", params={"q": "trust calibration", "layer": "hall"})
    assert r.status_code in (400, 404) and "not available" in r.text, r.text
    r = dave.get(f"/kb/research-commons/api/get/{world.pids['hall']['review']}", params={"layer": "hall"})
    assert r.status_code in (400, 404) and PAPERS["review"]["title"] not in r.text, r.text
    q = {"query": "SELECT label FROM up_hall.nodes WHERE kind = 'paper'"}
    titles = json.dumps(mcp_tool(world.as_("alice"), "research-commons", "sql", q))
    assert PAPERS["review"]["title"] in titles, titles
    res = _rpc_call(dave, "research-commons", "sql", q)
    assert res.get("isError") and PAPERS["review"]["title"] not in json.dumps(res), res
    rows = mcp_tool(dave, "research-commons", "sql", {"query": "SELECT label FROM nodes WHERE kind = 'paper'"})
    assert PAPERS["trust"]["title"] in json.dumps(rows) and PAPERS["review"]["title"] in json.dumps(rows)

    scoped = pat_client(world.base, world.mint("root", "hall only", kb="hall")["token"])
    assert scoped.get("/kb/hall/api/papers").status_code == 200
    assert scoped.get("/kb/ml4se/api/papers").status_code == 404
    assert mcp(scoped, "ml4se", "tools/list").status_code == 404
    assert world.as_("root").get("/kb/ml4se/api/papers").status_code == 200

    ro = pat_client(world.base, world.mint("alice", "reading only", read_only=True)["token"])
    pid = world.pids["hall"]["review"]
    assert ro.get("/kb/hall/api/papers").status_code == 200
    assert ro.post("/kb/hall/api/mark", json={"paper_id": pid, "status": "read"}).status_code == 403
    assert ro.put(f"/kb/hall/api/notes/{pid}", json={"text": "x"}).status_code == 403
    assert "mark" not in mcp_tools(ro, "hall")

    tok = world.mint("alice", "short-lived")
    short = pat_client(world.base, tok["token"])
    assert short.get("/api/me").status_code == 200
    assert world.browser["alice"].delete(f"/api/tokens/{tok['id']}").status_code == 200
    assert short.get("/api/me").status_code == 401
    assert short.get("/kb/hall/api/papers").status_code == 401
    assert mcp(short, "hall", "tools/list").status_code == 401

    # bob revokes his laptop's token: the next pull is refused, the mirrors stay readable offline.
    assert world.browser["bob"].delete(f"/api/tokens/{world.laptop_token['id']}").status_code == 200
    res = bob(world, "pull")
    assert res["status"] != "success" and {u["status"] for u in res["upstreams"]} <= {"failed", "denied", "stale", "error"}, res
    assert world.laptop_token["token"] not in json.dumps(res)
    assert {r["layer"] for r in bob(world, "search", "trust calibration")["results"]} >= {"hall"}
    world.laptop_token = world.mint("bob", "laptop again")
    world.mp.setenv("BOB_PAT", world.laptop_token["token"])
    assert bob(world, "pull")["status"] == "success"


def _rpc_call(client, slug: str, name: str, args: dict) -> dict:
    r = mcp(client, slug, "tools/call", {"name": name, "arguments": args})
    assert r.status_code == 200, r.text
    return r.json()["result"]


# Step 9 ------------------------------------------------------------------------------------------

def step9_restart_mid_job(world: World):
    """alice starts a sync on `hall` for a new paper while the model endpoint
    holds every card call, so the job is still running when the server stops
    (SIGTERM, as a rolling restart sends). While it runs, bob's next
    contribution waits in the queue, alice's personal notes still save, and
    team notes answer 409 (the KB is busy). After the restart the job reads
    `interrupted`, the audit log says so, the queued contribution is filed,
    the `validate` job passes, and the next sync cards the paper with nothing
    left behind by the stopped one."""
    alice = world.browser["alice"]
    upload(alice, "hall", paper_pdf(world.pdfs, "drift"))
    world.endpoint.hold()
    r = alice.post("/kb/hall/api/jobs", json={"kind": "sync"})
    assert r.status_code == 202, r.text
    job = r.json()["id"]
    assert world.endpoint.waiting.wait(60), "the job reached the card call"
    assert alice.get(f"/kb/hall/api/jobs/{job}").json()["status"] == "running"
    # While the job holds the KB: bob's next contribution waits in the queue, personal notes still save, and
    # a write to the KB's files answers 409 without naming anything on the server's disk.
    sent = bob(world, "contribute", "paper", world.pids["laptop"]["pairing"], "--to", "hall")
    assert sent["state"] == "queued" and sent["proposal"] is None, sent
    review = world.pids["hall"]["review"]
    assert alice.put(f"/kb/hall/api/notes/{review}", json={"text": "while the job runs"}).status_code == 200
    r = alice.put(f"/kb/hall/api/team-notes/{review}", json={"text": "Team: discuss on Friday."})
    assert r.status_code == 409 and str(world.data) not in r.text and "pid" not in r.text, r.text
    world.server.stop()
    world.endpoint.release()
    world.server.start()
    assert alice.get(f"/kb/hall/api/jobs/{job}").json()["status"] == "interrupted"
    audit = world.as_("root").get("/api/admin/audit", params={"action": "job.interrupted"}).json()
    assert audit["audit"], "the restart is in the audit log"
    [filed] = [c for c in bob(world, "contributions", "--to", "hall")["contributions"] if c["id"] == sent["id"]]
    assert filed["status"] == "open" and filed["proposal"], "the restarted server filed the queued contribution"
    assert alice.put(f"/kb/hall/api/team-notes/{review}", json={"text": "Team: discuss on Friday."}).status_code == 200
    run_job(alice, "hall", "validate")
    before = card_calls(world)
    run_job(alice, "hall", "sync")
    assert card_calls(world) - before == 1
    assert PAPERS["drift"]["title"] in paper_ids(alice, "hall")
    status = subprocess.run(["git", "-C", str(world.data / "kbs" / "hall"), "status", "--porcelain"],
                            capture_output=True, text=True).stdout
    assert status == "", status

# Step 10 -----------------------------------------------------------------------------------------

def table_rows(url: str) -> dict[str, list[dict]]:
    from server_support import _pg
    eng = sa.create_engine(_pg(url) if url.startswith("postgresql") else url)
    try:
        md = sa.MetaData()
        md.reflect(eng)
        with eng.connect() as con:
            return {name: [dict(r._mapping) for r in con.execute(sa.select(t))] for name, t in md.tables.items()}
    finally:
        eng.dispose()


def tar_text(data: bytes) -> str:
    with tarfile.open(fileobj=io.BytesIO(data)) as t:
        return "\n".join(f"== {m.name}\n" + t.extractfile(m).read().decode("utf-8", "replace") for m in t if m.isreg())


def step10_leak_audit(world: World):
    """The leak audit. Every personal note written in the scenario (alice's
    and bob's on `hall`, alice's on her hosted personal KB, bob's on an
    upstream paper and on his own paper) and bob's reading priorities are
    searched for in: every table of the control-plane database, every
    hosted KB folder, its full git history (`git log -p --all` and every
    object), every snapshot tarball on disk and from the API, every export
    remote, the audit log, every job log, the server's log, the paper cache,
    the requests the server's model key sent, and bob's contribution as
    `hall` filed it. A note may appear only in its author's overlay row,
    alice's personal note only in `u-alice` (her own KB), and bob's laptop
    state only on his laptop. No shared KB holds a `reading` block anywhere
    in its history, and bob's `skimmed` status lives in his overlay row
    only. Any other hit fails with its location."""
    markers = {NOTE["alice-hall"]: ALICE, NOTE["bob-hall"]: BOB, NOTE["alice-personal"]: ALICE, ASK[ALICE]: ALICE, ASK[BOB]: BOB,
               NOTE["bob-upstream"]: BOB, NOTE["bob-local"]: BOB,
               str(BOB_PRIORITY["upstream"]): BOB, str(BOB_PRIORITY["local"]): BOB,
               **{str(v): who for who, vals in UNIQUE_READING.items() for v in vals}}
    personal_kb = {NOTE["alice-personal"]}
    hits: list[str] = []

    def scan(where: str, text: str, allowed: set[str] = frozenset()):
        for m in markers:
            if m in text and m not in allowed:
                hits.append(f"{where}: {m[:30]}")

    # The database: a note only in its author's overlay row; `skimmed` (bob's status on hall) there too.
    tables = table_rows(world.db_url)
    users = {r["id"]: r["email"] for r in tables["users"]}
    assert {"overlays", "audit", "cache_entries", "ledger", "contributions", "jobs", "tokens"} <= set(tables)
    for name, rows in tables.items():
        for row in rows:
            text = json.dumps(row, default=str)
            own = set()
            if name in ("overlays", "asks"):
                own = {m for m, who in markers.items() if who == users.get(row["user_id"]) and m not in personal_kb}
            elif "skimmed" in text:
                hits.append(f"table {name}: a reading status outside the overlay")
            scan(f"table {name} row {row.get('id')}", text, own)
    overlay_text = json.dumps(tables["overlays"], default=str)
    assert NOTE["alice-hall"] in overlay_text and NOTE["bob-hall"] in overlay_text, "the overlays hold the notes"

    # Hosted folders, their histories, snapshots on disk and from the API, and the export remotes.
    for folder in sorted((world.data / "kbs").iterdir()):
        slug = folder.name
        allowed = personal_kb if slug == "u-alice" else set()
        for rel, text in files_text(folder, skip=(".git/",)).items():
            scan(f"kbs/{slug}/{rel}", text, allowed)
        history = git_history(folder)
        scan(f"git history of {slug}", history, allowed)
        if slug != "u-alice":
            assert not re.search(r"(?m)^[+ -]?reading:", history), f"a reading block in the history of {slug}"
        snap = world.as_("root").get(f"/kb/{slug}/api/snapshot")
        assert snap.status_code == 200
        scan(f"snapshot of {slug} from the API", tar_text(snap.content), allowed)
    for tarball in sorted((world.data / "snapshots").rglob("*.tar.gz")):
        scan(f"snapshot file {tarball.relative_to(world.data)}", tar_text(tarball.read_bytes()),
             personal_kb if tarball.parent.name == "u-alice" else set())
    remotes = sorted(world.exports.glob("*.git"))
    assert len(remotes) == len(SHARED)
    for remote in remotes:
        history = git_history(remote)
        assert "Prompt Provenance" in history or remote.stem != "hall", "the export holds bob's contribution"
        scan(f"export remote {remote.name}", history)
        assert not re.search(r"(?m)^[+ -]?reading:", history), f"a reading block in the export {remote.name}"

    # Logs, the audit log over the API, everything else in the data dir, and what the server's key sent.
    logs = sorted((world.data / "jobs").glob("*.log"))
    assert len(logs) >= 8
    for log in logs:
        scan(f"job log {log.name}", log.read_text(errors="replace"))
    scan("server log", world.server_log.read_text(errors="replace"))
    audit = world.as_("root").get("/api/admin/audit", params={"limit": 1000}).json()
    scan("audit log", json.dumps(audit))
    for rel, text in files_text(world.data, skip=("kbs/", "snapshots/", "control.sqlite", "backups/")).items():
        scan(f"data/{rel}", text)
    for i, req in enumerate(world.endpoint.requests):
        if req["headers"].get("authorization") != f"Bearer {SERVER_MODEL_KEY}":
            continue                                     # bob's laptop, on his own key, with his own data
        asker = next((who for who, (a, b) in world.ask_requests.items() if a <= i < b), None)
        own = {m for m, who in markers.items() if who == asker and m not in personal_kb}
        scan(f"model request {i} on the server's key", json.dumps(req["body"]), own)

    # bob's contribution as hall filed it: his paper, his name, nothing of his own state.
    filed = files_text(world.data / "kbs" / "hall" / "proposals")
    [(rel, text)] = [(r, t) for r, t in filed.items() if world.contribution["paper"] in r]
    assert "Prompt Provenance" in text and BOB in text
    assert not any(m in text for m in markers), rel
    assert hits == [], "\n".join(hits)


# Step 11 -----------------------------------------------------------------------------------------

def sample(world: World) -> dict:
    """Answers to a sample of routes for each person, personal state included."""
    pids = world.pids
    paths = {"alice": ["/api/kbs", f"/kb/hall/api/get/{pids['hall']['trust']}", "/kb/hall/api/papers", "/kb/hall/api/queue",
                       f"/kb/u-alice/api/get/{pids['u-alice']['trust']}", "/api/ledger", "/kb/hall/api/proposals"],
             "bob": ["/api/kbs", f"/kb/hall/api/get/{pids['hall']['trust']}", "/kb/hall/api/papers", "/kb/hall/api/queue",
                     "/kb/hall/api/contributions", f"/kb/u-alice/api/get/{pids['u-alice']['trust']}"],
             "carol": ["/api/kbs", f"/kb/ml4se/api/get/{pids['ml4se']['retrieval']}", "/api/ledger"],
             "dave": ["/api/kbs", "/kb/hall/api/papers",
                      f"/kb/research-commons/api/near-hits/{pids['research-commons']['review']}"]}
    out = {}
    for who, ps in paths.items():
        for p in ps:
            r = world.as_(who).get(p)
            out[(who, p)] = (r.status_code, r.json())
    return out


def step11_backup_and_restore(world: World):
    """root takes a JSON backup while the server runs, restores it into a
    fresh database (another SQLite file, or another Postgres schema), and
    starts the server on it with the same data folder. Every person's
    tokens still work, and the sample of routes answers exactly as before:
    their KB lists, records with their own reading state and notes, the
    queue, the ledger, contributions, and near hits. alice can sign in
    through OIDC again (browser sessions are not part of a backup, so her old
    one has ended), and new rows of every kind go into the restored
    database."""
    assert bob(world, "pull")["status"] == "success"
    before = sample(world)
    assert before[("alice", f"/kb/hall/api/get/{world.pids['hall']['trust']}")][1]["personal_notes"] == NOTE["alice-hall"]
    assert before[("bob", f"/kb/hall/api/get/{world.pids['hall']['trust']}")][1]["personal_notes"] == NOTE["bob-hall"]
    archive = world.tmp / "backup.tar.gz"
    r = subprocess.run([*acadus_cmd(), "server", "backup", "--config", str(world.config), "--format", "json",
                        "--out", str(archive)], env=world.env, capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr
    assert archive.stat().st_mode & 0o077 == 0, "a backup holds personal state and is readable by its owner only"
    old_browser = world.browser["alice"]
    url = world.fresh_db()
    restored = world.tmp / "server-restored.toml"
    restored.write_text(server_toml(world.data, url, world.port, world.issuer.issuer, world.endpoint.url, world.imports))
    r = subprocess.run([*acadus_cmd(), "server", "restore", str(archive), "--config", str(restored)], env=world.env,
                       capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr
    world.server.stop()
    world.server = ServerProcess(restored, world.port, world.env, world.server_log).start()
    after = sample(world)
    diff = [k for k in before if before[k] != after[k]]
    assert not diff, [(k, before[k], after[k]) for k in diff[:3]]
    assert old_browser.get("/api/me").status_code == 401, "browser sessions are not in the backup"
    world.sign_in("alice")
    alice = world.browser["alice"]
    assert alice.get(f"/kb/hall/api/get/{world.pids['hall']['trust']}").json()["personal_notes"] == NOTE["alice-hall"]
    # New rows in every kind of table the restore filled: a token, a grant, a mark, notes, a job, a group.
    fresh = pat_client(world.base, world.mint("alice", "after the restore")["token"])
    assert fresh.get("/api/me").status_code == 200
    world.root_api("POST", "/api/admin/groups", json={"name": "hall-reading-group", "parent": "hall"})
    world.root_api("POST", "/api/admin/grants", json={"kb": "ml4se", "principal_type": "group", "principal": "hall-reading-group",
                                                      "role": "reader"})
    assert alice.post("/kb/hall/api/mark", json={"paper_id": world.pids["hall"]["review"], "status": "reading"}).status_code == 200
    assert alice.put(f"/kb/hall/api/notes/{world.pids['hall']['review']}", json={"text": "after the restore"}).status_code == 200
    run_job(alice, "hall", "validate")
    res = bob(world, "pull")
    assert res["status"] == "success" and {u["status"] for u in res["upstreams"]} == {"unchanged"}, res

# The scenario ------------------------------------------------------------------------------------

@pytest.fixture(params=["sqlite", "postgres"])
def world(request, tmp_path, monkeypatch):
    for k in ("ACADUS_USER", "ACADUS_KB_ROOT", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"):
        monkeypatch.delenv(k, raising=False)
    # bob's laptop runs in this process: any request to a real service goes to a closed port and fails at once.
    for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
        monkeypatch.setenv(k, "http://127.0.0.1:9")
    monkeypatch.setenv("NO_PROXY", "127.0.0.1,localhost")
    monkeypatch.setenv("no_proxy", "127.0.0.1,localhost")
    with contextlib.ExitStack() as stack:
        url = stack.enter_context(temp_db_url(request.param, tmp_path))
        w = World(tmp_path, url, request.param, monkeypatch)
        restored = tmp_path / "restored-db"
        restored.mkdir()
        w.fresh_db = lambda: stack.enter_context(temp_db_url(request.param, restored))
        try:
            yield w
        finally:
            w.close()


STEPS = [build_org, step1_sign_in, step2_alice_cards_hall, step3_carol_reuses_alices_card, step4_near_hits,
         step5_bob_on_his_laptop, step6_bob_contributes, step7_personal_state_isolation, step8_acl_changes,
         step9_restart_mid_job, step10_leak_audit, step11_backup_and_restore]


@pytest.mark.slow     # about a minute: one real server process walked through the whole story; CI runs it too
def test_the_org_scenario(world):
    t0 = time.time()
    for step in STEPS:
        t = time.time()
        step(world)
        print(f"{step.__name__}: {time.time() - t:.1f}s")
    print(f"org scenario on {world.db_kind}: {time.time() - t0:.1f}s")
