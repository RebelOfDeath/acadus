"""Authorization: roles from direct, group, nested group, org, and admin
grants; 404 for KBs a person cannot read on every KB route; token scope and
read-only; the admin rules that stop lockouts; slugs that try to escape."""
import pytest
from server_support import ADMIN, sa

from acadus_kb.kb import KBError
from acadus_kb.server import authz, db as D, hosting

ALICE, BOB, CAROL, DAVE, ERIN = (f"{n}@example.org" for n in ("alice", "bob", "carol", "dave", "erin"))

# Every KB route, with a body where one is needed. Each must answer 404 for a KB the caller cannot read.
KB_ROUTES = [("GET", "/kb/{s}/api/info", None), ("GET", "/kb/{s}/api/snapshot", None), ("GET", "/kb/{s}/api/jobs", None),
             ("POST", "/kb/{s}/api/jobs", {"kind": "validate"}), ("GET", "/kb/{s}/api/jobs/1", None),
             ("GET", "/kb/{s}/api/jobs/1/log", None), ("GET", "/kb/{s}/api/grants", None),
             ("POST", "/kb/{s}/api/grants", {"principal_type": "org", "role": "reader"}),
             ("DELETE", "/kb/{s}/api/grants/1", None), ("PUT", "/kb/{s}/api/export", {"remote": None}),
             ("DELETE", "/kb/{s}/api/kb", None)]


def call(c, method, path, body=None):
    return c.request(method, path, json=body) if body is not None else c.request(method, path)


@pytest.fixture
def jbr(org):
    """research > se-research > hall > hall-copilot-study, research > ml-research > ml4se."""
    A = org.admin
    for name, parent in (("research", None), ("se-research", "research"), ("hall", "se-research"),
                         ("hall-copilot-study", "hall"), ("ml-research", "research"), ("ml4se", "ml-research")):
        A.add_group("test", name, parent)
    for g, e in (("hall", ALICE), ("hall-copilot-study", BOB), ("ml4se", CAROL), ("research", DAVE)):
        A.add_member("test", g, e)
    for slug in ("research-commons", "hall", "ml4se", "hall-copilot-study"):
        org.kb(slug)
    A.add_grant("test", "research-commons", "org", None, "reader")
    A.add_grant("test", "research-commons", "user", ALICE, "maintainer")
    A.add_grant("test", "hall", "group", "hall", "contributor")
    A.add_grant("test", "hall", "user", ALICE, "maintainer")
    A.add_grant("test", "ml4se", "group", "ml4se", "maintainer")
    A.add_grant("test", "hall-copilot-study", "group", "hall-copilot-study", "contributor")
    A.add_grant("test", "hall-copilot-study", "group", "se-research", "reader")
    A.add_user("test", ERIN)
    return org


def role(org, email, slug):
    with org.db.read() as con:
        user = dict(con.execute(sa.select(D.users).where(D.users.c.email == email)).first()._mapping)
        kb_id = con.execute(sa.select(D.kbs.c.id).where(D.kbs.c.slug == slug)).scalar()
        return authz.role_for(con, user, kb_id, org.admin.is_admin(user))


def test_roles_follow_groups_downward_only(jbr):
    expect = {
        (ALICE, "research-commons"): "maintainer", (ALICE, "hall"): "maintainer", (ALICE, "ml4se"): None,
        (ALICE, "hall-copilot-study"): "reader",       # se-research's grant reaches hall's members (hall is below se-research)
        (BOB, "hall"): "contributor",                   # a grant to hall reaches its child group's members
        (BOB, "hall-copilot-study"): "contributor", (BOB, "research-commons"): "reader", (BOB, "ml4se"): None,
        (CAROL, "ml4se"): "maintainer", (CAROL, "hall"): None, (CAROL, "hall-copilot-study"): None,
        (DAVE, "hall"): None, (DAVE, "hall-copilot-study"): None,   # a member of research is not a member of its children
        (DAVE, "research-commons"): "reader", (ERIN, "research-commons"): "reader", (ERIN, "hall"): None,
    }
    for (email, slug), want in expect.items():
        assert role(jbr, email, slug) == want, (email, slug)
    jbr.admin.add_user("test", ADMIN)
    assert role(jbr, ADMIN, "ml4se") == "owner", "admins are owner everywhere"


def test_the_landing_page_and_kbs_list_show_readable_kbs_only(jbr):
    kbs = {k["slug"]: k["role"] for k in jbr.as_user(BOB).get("/api/kbs").json()["kbs"]}
    assert kbs == {"research-commons": "reader", "hall": "contributor", "hall-copilot-study": "contributor"}
    page = jbr.as_user(BOB).get("/").text
    assert "hall-copilot-study" in page and "ml4se" not in page
    assert {k["slug"] for k in jbr.as_user(ERIN).get("/api/me").json()["kbs"]} == {"research-commons"}


def test_membership_and_grant_changes_apply_on_the_next_request(jbr):
    bob = jbr.as_user(BOB)
    assert bob.get("/kb/hall/api/info").json()["role"] == "contributor"
    jbr.admin.remove_member("test", "hall-copilot-study", BOB)
    assert bob.get("/kb/hall/api/info").status_code == 404
    assert bob.get("/kb/research-commons/api/info").status_code == 200, "the org grant remains"
    jbr.admin.add_member("test", "hall", BOB)
    assert bob.get("/kb/hall/api/info").status_code == 200
    gid = jbr.admin.find_grant("hall", "group", "hall")
    jbr.admin.remove_grant("test", "hall", gid)
    assert bob.get("/kb/hall/api/info").status_code == 404
    jbr.admin.set_parent("test", "hall", None)
    assert role(jbr, ALICE, "hall-copilot-study") is None, "moving hall out of se-research ends the se-research grant for its members"


def test_highest_role_wins(jbr):
    jbr.admin.add_grant("test", "research-commons", "group", "hall", "contributor")
    assert role(jbr, BOB, "research-commons") == "contributor"
    assert role(jbr, ALICE, "research-commons") == "maintainer"


def test_unreadable_and_missing_kbs_are_the_same_404_on_every_route(jbr):
    dave = jbr.as_user(DAVE)
    for method, path, body in KB_ROUTES:
        hidden = call(dave, method, path.format(s="hall"), body)
        missing = call(dave, method, path.format(s="no-such-kb"), body)
        assert hidden.status_code == missing.status_code == 404, (method, path, hidden.text)
        assert hidden.json() == missing.json() == {"error": "not found"}
    assert (jbr.folder("hall") / "acadus-kb.toml").exists(), "nothing was deleted"


def test_low_roles_cannot_use_higher_routes(jbr):
    erin, bob, alice, carol = (jbr.as_user(e) for e in (ERIN, BOB, ALICE, CAROL))
    # erin reads research-commons; bob contributes to hall; alice maintains hall; carol maintains ml4se.
    for c, slug in ((erin, "research-commons"), (bob, "hall")):
        assert c.post(f"/kb/{slug}/api/jobs", json={"kind": "validate"}).status_code == 403
        assert c.get(f"/kb/{slug}/api/jobs").status_code == 200
    for c, slug in ((erin, "research-commons"), (bob, "hall"), (alice, "hall"), (carol, "ml4se")):
        assert c.get(f"/kb/{slug}/api/grants").status_code == 403
        assert c.post(f"/kb/{slug}/api/grants", json={"principal_type": "org", "role": "owner"}).status_code == 403
        assert c.put(f"/kb/{slug}/api/export", json={"remote": "https://example.org/x.git"}).status_code == 403
        assert c.delete(f"/kb/{slug}/api/kb").status_code == 403
    assert alice.post("/kb/hall/api/jobs", json={"kind": "validate"}).status_code == 202
    for path in ("/api/admin/users", "/api/admin/groups", "/api/admin/kbs", "/api/admin/grants", "/api/admin/audit",
                 "/api/admin/tokens", "/api/admin/jobs"):
        assert alice.get(path).status_code == 403, path
    assert alice.post("/api/admin/kbs", json={"slug": "mine"}).status_code == 403
    assert alice.patch(f"/api/admin/users/{ALICE}", json={"admin": True}).status_code == 403
    jbr.worker.wait_idle(60)


def test_owners_manage_their_kb_but_keep_one_owner(jbr):
    jbr.admin.add_grant("test", "ml4se", "user", CAROL, "owner")
    carol = jbr.as_user(CAROL)
    grants = carol.get("/kb/ml4se/api/grants").json()["grants"]
    mine = next(g for g in grants if g["principal"] == CAROL)
    assert carol.post("/kb/ml4se/api/grants", json={"principal_type": "user", "principal": DAVE, "role": "reader"}).status_code == 201
    assert jbr.as_user(DAVE).get("/kb/ml4se/api/info").status_code == 200
    r = carol.delete(f"/kb/ml4se/api/grants/{mine['id']}")
    assert r.status_code == 400 and "last owner" in r.json()["error"]
    other = carol.get("/kb/hall/api/grants")
    assert other.status_code == 404, "an owner of one KB manages that KB only"
    # The export token goes to the export remote, so only an admin sets one (M4b, review finding 1).
    r = carol.put("/kb/ml4se/api/export", json={"remote": "https://github.com/org/ml4se.git"})
    assert r.status_code == 403 and "admin" in r.json()["error"]
    r = jbr.root().put("/kb/ml4se/api/export", json={"remote": "ext::sh%20-c%20touch%20/tmp/pwned"})
    assert r.status_code == 400 and "transport" in r.json()["error"]
    assert jbr.root().put("/kb/ml4se/api/export", json={"remote": "https://github.com/org/ml4se.git"}).status_code == 200
    assert jbr.root().delete(f"/kb/ml4se/api/grants/{mine['id']}").status_code == 200, "an admin may"
    assert carol.put("/kb/ml4se/api/export", json={"remote": None}).status_code == 403, "back to maintainer"


def test_kb_scoped_and_read_only_tokens(jbr):
    scoped = jbr.as_user(ALICE, kb="hall")
    assert scoped.get("/kb/hall/api/info").status_code == 200
    assert scoped.get("/kb/research-commons/api/info").status_code == 404, "a scoped token sees one KB"
    assert scoped.get("/kb/research-commons/api/snapshot").status_code == 404
    assert [k["slug"] for k in scoped.get("/api/kbs").json()["kbs"]] == ["hall"]
    assert scoped.get("/api/tokens").status_code == 403
    jbr.admin.add_user("test", ADMIN)
    root_scoped = jbr.as_user(ADMIN, kb="hall")
    assert root_scoped.get("/api/admin/users").status_code == 403, "an admin's scoped token is not an admin key"
    assert root_scoped.get("/kb/ml4se/api/info").status_code == 404
    ro = jbr.as_user(ALICE, read_only=True)
    assert ro.get("/kb/hall/api/jobs").status_code == 200 and ro.get("/kb/hall/api/snapshot").status_code == 200
    for method, path, body in KB_ROUTES:
        if method != "GET":
            assert call(ro, method, path.format(s="hall"), body).status_code == 403, (method, path)
    assert jbr.as_user(ADMIN, read_only=True).post("/api/admin/users", json={"email": "x@example.org"}).status_code == 403
    with pytest.raises(KBError, match="no KB"):
        jbr.admin.create_token("test", CAROL, "x", kb="hall")


# Groups ----------------------------------------------------------------------------------------

def test_group_cycles_are_refused(org):
    A = org.admin
    A.add_group("test", "a")
    A.add_group("test", "b", "a")
    A.add_group("test", "c", "b")
    for child, parent in (("a", "c"), ("a", "b"), ("b", "c"), ("a", "a")):
        with pytest.raises(KBError, match="ancestor|own parent"):
            A.set_parent("test", child, parent)
    r = org.root().patch("/api/admin/groups/a", json={"parent": "c"})
    assert r.status_code == 400
    assert {g["name"]: g["parent"] for g in A.list_groups()} == {"a": None, "b": "a", "c": "b"}
    A.set_parent("test", "c", "a")
    assert {g["name"]: g["parent"] for g in A.list_groups()}["c"] == "a"


def test_deep_nesting(org):
    A = org.admin
    A.add_group("test", "g0")
    for i in range(1, 60):
        A.add_group("test", f"g{i}", f"g{i - 1}")
    A.add_member("test", "g59", BOB)
    org.kb("deep")
    A.add_grant("test", "deep", "group", "g0", "reader")
    assert org.as_user(BOB).get("/kb/deep/api/info").json()["role"] == "reader"
    A.add_member("test", "g0", CAROL)
    A.add_grant("test", "deep", "group", "g59", "owner")
    assert role(org, CAROL, "deep") == "reader", "the deepest group's grant does not climb up"
    with pytest.raises(KBError, match="ancestor"):
        A.set_parent("test", "g0", "g59")


def test_groups_with_children_cannot_be_deleted_and_deleting_drops_grants(org):
    A = org.admin
    A.add_group("test", "parent")
    A.add_group("test", "child", "parent")
    with pytest.raises(KBError, match="child groups"):
        A.delete_group("test", "parent")
    org.kb("k")
    A.add_member("test", "child", BOB)
    A.add_grant("test", "k", "group", "child", "reader")
    A.delete_group("test", "child")
    assert A.list_grants("k") == [] and role(org, BOB, "k") is None
    A.delete_group("test", "parent")


@pytest.mark.parametrize("name", ["..", "a/b", "A", "-a", "a-", "", "a" * 65, "ü"])
def test_group_names_are_checked(org, name):
    with pytest.raises(KBError):
        org.admin.add_group("test", name)


# Admins and users -------------------------------------------------------------------------------

def test_an_admin_cannot_remove_their_own_admin(org):
    root = org.root()
    root.post("/api/admin/users", json={"email": ALICE, "admin": True})
    alice = org.as_user(ALICE)
    assert alice.get("/api/admin/users").status_code == 200
    r = alice.patch(f"/api/admin/users/{ALICE}", json={"admin": False})
    assert r.status_code == 400 and "your own" in r.json()["error"]
    assert alice.delete(f"/api/admin/users/{ALICE}").status_code == 400
    r = alice.patch(f"/api/admin/users/{ADMIN}", json={"admin": False})
    assert r.status_code in (400, 404)
    org.admin.add_user("test", ADMIN)
    r = alice.patch(f"/api/admin/users/{ADMIN}", json={"admin": False})
    assert r.status_code == 400 and "server.admins" in r.json()["error"]
    assert root.patch(f"/api/admin/users/{ALICE}", json={"admin": False}).status_code == 200
    assert alice.get("/api/admin/users").status_code == 403


def test_deleting_a_user_who_owns_kbs(org):
    A = org.admin
    org.kb("solo", owner=ALICE)
    org.kb("pair", owner=ALICE)
    A.add_grant("test", "pair", "user", BOB, "owner")
    alice = org.as_user(ALICE)
    r = org.root().delete(f"/api/admin/users/{ALICE}")
    assert r.status_code == 409 and "solo" in r.json()["error"] and "pair" not in r.json()["error"]
    assert alice.get("/api/me").status_code == 200, "a refused delete changes nothing"
    A.add_grant("test", "solo", "user", CAROL, "owner")
    from acadus_kb.server.overlay import DbOverlayBackend
    kb = A.get_kb("solo")
    DbOverlayBackend(org.db, kb["id"]).set_notes(ALICE, "p", "alice private")
    assert org.root().delete(f"/api/admin/users/{ALICE}").status_code == 200
    assert alice.get("/api/me").status_code == 401
    assert all(g["principal"] != ALICE for g in A.list_grants())
    with org.db.read() as con:
        assert con.execute(sa.select(sa.func.count()).select_from(D.overlays)).scalar() == 0
    assert A.list_kbs()[0]["created_by"] is None or A.list_kbs()[0]["created_by"] != ALICE
    assert org.root().delete(f"/api/admin/users/{ALICE}").status_code == 404


def test_users_outside_the_allowed_domains_cannot_be_added(org):
    assert org.root().post("/api/admin/users", json={"email": "erin@elsewhere.net"}).status_code == 400
    org.kb("k")
    r = org.root().post("/api/admin/grants", json={"kb": "k", "principal_type": "user", "principal": "erin@elsewhere.net",
                                                   "role": "reader"})
    assert r.status_code == 400


def test_a_personal_kb_takes_only_its_owner(org):
    org.kb("u-alice", owner=ALICE, kind="personal")
    for ptype, who, r in (("user", BOB, "reader"), ("org", None, "reader"), ("user", BOB, "owner")):
        with pytest.raises(KBError, match="single owner"):
            org.admin.add_grant("test", "u-alice", ptype, who, r)
    org.admin.add_grant("test", "u-alice", "user", ALICE, "owner")
    org.admin.add_user("test", BOB)
    assert role(org, BOB, "u-alice") is None and role(org, ALICE, "u-alice") == "owner"


def test_every_admin_change_is_audited(org):
    root = org.root()
    root.post("/api/admin/users", json={"email": BOB})
    root.post("/api/admin/groups", json={"name": "team"})
    root.post("/api/admin/groups/team/members", json={"email": BOB})
    root.post("/api/admin/kbs", json={"slug": "k", "name": "K"})
    root.post("/api/admin/grants", json={"kb": "k", "principal_type": "group", "principal": "team", "role": "reader"})
    root.patch("/api/admin/kbs/k", json={"export_remote": "https://github.com/org/k.git"})
    root.delete("/api/admin/groups/team/members/" + BOB)
    gid = root.get("/api/admin/grants?kb=k").json()["grants"][0]["id"]
    root.delete(f"/api/admin/grants/{gid}")
    root.delete("/api/admin/kbs/k")
    actions = [a["action"] for a in root.get("/api/admin/audit?limit=50").json()["audit"]]
    for a in ("user.create", "group.create", "group.member.add", "kb.create", "grant.set", "kb.update",
              "group.member.remove", "grant.remove", "kb.delete"):
        assert a in actions, a
    assert all(a["actor"] == "admin@localhost" for a in root.get("/api/admin/audit?action=kb.create").json()["audit"])


# Slugs and paths --------------------------------------------------------------------------------

@pytest.mark.parametrize("slug", ["..", ".", "kb/../x", "../x", "a/b", "HALL", "-x", "x-", "a_b", "a.b", "", " x",
                                  "a" * 65, "x\x00", "%2e%2e", "~root", "ü"])
def test_bad_slugs(org, slug):
    with pytest.raises(KBError):
        hosting.check_slug(slug)
    with pytest.raises(KBError):
        hosting.kb_folder(org.cfg, slug)
    with pytest.raises(KBError):
        org.admin.create_kb("test", None, slug)


def test_good_slugs_stay_inside_the_kbs_folder(org):
    for slug in ("a", "hall", "u-alice", "research-commons", "a" * 64, "2026"):
        assert hosting.kb_folder(org.cfg, slug).parent == org.cfg.kbs_dir.resolve()


@pytest.mark.parametrize("path", ["/kb/../api/info", "/kb/%2e%2e/api/info", "/kb/kb%2F..%2Fx/api/info", "/kb/HALL/api/info",
                                  "/kb/hall%2F../api/info", "/kb/.%2e/api/snapshot", "/kb//api/info", "/kb/hall/../hall/api/info"])
def test_path_traversal_in_urls(jbr, path):
    alice = jbr.as_user(ALICE)
    r = alice.get(path)
    assert r.status_code == 404 or (r.status_code == 200 and r.json().get("slug") == "hall"), (path, r.status_code)
