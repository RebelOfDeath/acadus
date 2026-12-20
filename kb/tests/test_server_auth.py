"""Sign-in and identity: token mode, header mode, OIDC against a local fake
issuer, browser sessions, CSRF, and personal access tokens."""
import hashlib
import json
import time
from urllib.parse import parse_qs, urlsplit

import pytest
import requests
from fake_oidc import FakeIssuer
from server_support import PROXY_SECRET, SESSION_SECRET, TOKEN, build_org, make_cfg, sa

from acadus_kb.kb import KBError
from acadus_kb.server import auth as AU, config as C, db as D
from acadus_kb.server.oidc import safe_next

BOB = "bob@example.org"


def login_token(c, next_path="/"):
    return c.post("/auth/login", data={"token": TOKEN, "next": next_path})


def csrf(c) -> str:
    return c.get("/api/me").json()["csrf_token"]


# Token mode and sessions ---------------------------------------------------------------------

def test_nothing_is_public_but_healthz_and_login(org):
    c = org.client()
    assert c.get("/healthz").text == "ok"
    for path in ("/api/me", "/api/kbs", "/api/tokens", "/api/admin/users", "/kb/x/api/info"):
        assert c.get(path).status_code == 401, path
    assert c.get("/").status_code == 302 and c.get("/").headers["location"] == "/auth/login"
    assert c.get("/auth/login").status_code == 200
    assert c.get("/api/me", headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert c.get("/api/me", headers={"Authorization": "Basic Zm9vOmJhcg=="}).status_code == 401
    assert c.get("/api/me", headers={"Authorization": f"Bearer {TOKEN}"}).json()["admin"] is True


def test_security_headers(org):
    r = org.client().get("/auth/login")
    assert r.headers["x-frame-options"] == "DENY" and r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["referrer-policy"] == "no-referrer" and "frame-ancestors 'none'" in r.headers["content-security-policy"]
    assert org.root().get("/api/me").headers["cache-control"] == "no-store"


def test_token_login_sets_a_lax_httponly_session(org):
    c = org.client()
    r = c.post("/auth/login", data={"token": "nope"})
    assert r.status_code == 401 and "acadus_session" not in r.headers.get("set-cookie", "")
    r = login_token(c)
    assert r.status_code == 303 and r.headers["location"] == "/"
    cookie = r.headers["set-cookie"].lower()
    assert "acadus_session=" in cookie and "httponly" in cookie and "samesite=lax" in cookie and "secure" not in cookie
    me = c.get("/api/me").json()
    assert me["via"] == "session" and me["admin"] is True and len(me["csrf_token"]) > 20
    assert "Signed in as" in c.get("/").text


def test_https_base_url_makes_host_only_secure_cookies(tmp_path, db_url, server_env):
    o = build_org(make_cfg(tmp_path, db_url, server={"public_base_url": "https://kb.example.org"}))
    from starlette.testclient import TestClient
    c = TestClient(o.app, base_url="https://kb.example.org", follow_redirects=False)
    r = login_token(c)
    cookie = r.headers["set-cookie"]
    assert cookie.startswith("__Host-acadus_session=") and "Secure" in cookie and "Path=/" in cookie
    assert "Domain" not in cookie
    assert c.get("/api/me").json()["via"] == "session"
    o.db.dispose()


def test_csrf_is_required_for_cookie_requests_only(org):
    c = org.client()
    login_token(c)
    token = csrf(c)
    assert c.post("/api/tokens", json={"name": "x"}).status_code == 403
    assert c.post("/api/tokens", json={"name": "x"}, headers={"X-CSRF-Token": "wrong"}).status_code == 403
    assert c.post("/api/tokens", json={"name": "x"}, headers={"X-CSRF-Token": token}).status_code == 201
    # Another session's token does not work for this one.
    other = org.client()
    login_token(other)
    assert c.post("/api/tokens", json={"name": "y"}, headers={"X-CSRF-Token": csrf(other)}).status_code == 403
    # A bearer token is not ambient and needs none.
    assert org.root().post("/api/admin/users", json={"email": "z@example.org"}).status_code == 201
    # Safe methods never need it.
    assert c.get("/api/tokens").status_code == 200


def test_session_fixation_a_planted_session_is_ended_at_login(org):
    attacker = org.client()
    login_token(attacker)
    planted = attacker.cookies.get("acadus_session")
    victim = org.client()
    victim.cookies.set("acadus_session", planted)
    r = login_token(victim)
    fresh = r.cookies.get("acadus_session")
    assert fresh and fresh != planted
    assert attacker.get("/api/me").status_code == 401, "the planted session must not survive the login"
    assert org.client(cookies={"acadus_session": fresh}).get("/api/me").status_code == 200


def test_tampered_cookies_are_rejected(org):
    c = org.client()
    login_token(c)
    good = c.cookies.get("acadus_session")
    sid, mac = good.rsplit(".", 1)
    flipped = mac[:-1] + ("A" if mac[-1] != "A" else "B")
    other_key = AU.Signer(b"some-other-key-0123456789").sign("session", sid)
    other_purpose = org.srv.signer.sign("oidc-flow", sid)
    for value in (f"{sid}.{flipped}", sid, f"{sid}x.{mac}", other_key, other_purpose, "", "...", good + "x"):
        assert org.client(cookies={"acadus_session": value}).get("/api/me").status_code == 401, value
    # A correctly signed id that no session has.
    forged = org.srv.signer.sign("session", "not-a-session-id")
    assert org.client(cookies={"acadus_session": forged}).get("/api/me").status_code == 401


def test_sessions_are_stored_hashed_and_expire(org):
    c = org.client()
    login_token(c)
    sid = org.srv.signer.unsign("session", c.cookies.get("acadus_session"))
    with org.db.read() as con:
        rows = [dict(r._mapping) for r in con.execute(sa.select(D.sessions))]
    assert len(rows) == 1 and sid not in json.dumps(rows) and rows[0]["sid_hash"] == hashlib.sha256(sid.encode()).hexdigest()
    with org.db.tx() as con:
        con.execute(D.sessions.update().values(expires_at="2000-01-01T00:00:00Z"))
    assert c.get("/api/me").status_code == 401


def test_logout_ends_the_session(org):
    c = org.client()
    login_token(c)
    cookie = c.cookies.get("acadus_session")
    assert c.post("/auth/logout").status_code == 403, "logout needs the CSRF token"
    r = c.post("/auth/logout", data={"csrf": csrf(c)})
    assert r.status_code == 303 and r.headers["location"] == "/auth/login"
    assert "acadus_session=" in r.headers["set-cookie"] and "Max-Age=0" in r.headers["set-cookie"]
    assert org.client(cookies={"acadus_session": cookie}).get("/api/me").status_code == 401
    actions = [a["action"] for a in org.admin.list_audit()]
    assert "login" in actions and "logout" in actions


@pytest.mark.parametrize("value", ["https://evil.example/x", "//evil.example", "/\\evil.example", "\\\\evil", "http:/x",
                                   "javascript:alert(1)", "/\t/evil.example", "/%0d%0aSet-Cookie:x", "", None, "evil"])
def test_next_never_leaves_the_server(value):
    out = safe_next(value)
    assert out.startswith("/") and not out.startswith("//") and "\\" not in out and "\n" not in out


def test_open_redirect_through_login_next(org):
    c = org.client()
    r = c.post("/auth/login", data={"token": TOKEN, "next": "https://evil.example/steal"})
    assert r.headers["location"] == "/"
    r = c.post("/auth/login", data={"token": TOKEN, "next": "/kb/hall/?tab=papers"})
    assert r.headers["location"] == "/kb/hall/?tab=papers"
    page = c.get("/auth/login?next=//evil.example").text
    assert "evil.example" not in page


# Header mode -----------------------------------------------------------------------------------

@pytest.fixture
def header_org(tmp_path, db_url, server_env):
    o = build_org(make_cfg(tmp_path, db_url, mode="header"))
    yield o
    o.db.dispose()


def hdr(email=BOB, secret=PROXY_SECRET):
    h = {"X-Auth-Request-Email": email}
    if secret is not None:
        h["X-Acadus-Proxy-Secret"] = secret
    return h


def test_header_mode_trusts_the_identity_only_with_the_proxy_secret(header_org):
    c = header_org.client()
    assert c.get("/api/me", headers=hdr(secret=None)).status_code == 401, "spoofed header without the secret"
    assert c.get("/api/me", headers=hdr(secret="wrong")).status_code == 401
    assert c.get("/api/me", headers=hdr(secret=PROXY_SECRET[:-1])).status_code == 401
    assert c.get("/api/me", headers={"X-Acadus-Proxy-Secret": PROXY_SECRET}).status_code == 401, "missing identity"
    assert c.get("/api/me", headers=hdr(email="erin@elsewhere.net")).status_code == 403, "disallowed domain"
    assert c.get("/api/me", headers=hdr(email="not-an-email")).status_code == 400
    with header_org.db.read() as con:
        assert AU.find_user(con, BOB) is None
    me = c.get("/api/me", headers=hdr(email="Bob@Example.org"))
    assert me.status_code == 200 and me.json()["email"] == BOB and me.json()["via"] == "header"
    assert any(a["action"] == "user.create" and a["target"] == BOB for a in header_org.admin.list_audit())
    assert c.get("/", headers=hdr(secret="wrong")).status_code == 401


def test_header_mode_proxy_secret_is_compared_in_constant_time(header_org, monkeypatch):
    seen = []
    real = AU.hmac.compare_digest

    def spy(a, b):
        seen.append((a, b))
        return real(a, b)
    monkeypatch.setattr(AU.hmac, "compare_digest", spy)
    header_org.client().get("/api/me", headers=hdr(secret="guess"))
    assert (b"guess", PROXY_SECRET.encode()) in seen


def test_header_mode_needs_csrf_for_writes_and_accepts_pats_without_the_proxy(header_org):
    c = header_org.client()
    token = c.get("/api/me", headers=hdr()).json()["csrf_token"]
    assert c.post("/api/tokens", json={"name": "cli"}, headers=hdr()).status_code == 403
    r = c.post("/api/tokens", json={"name": "cli"}, headers={**hdr(), "X-CSRF-Token": token})
    assert r.status_code == 201
    pat = r.json()["token"]
    assert c.get("/api/me", headers={"Authorization": f"Bearer {pat}"}).json()["via"] == "pat"
    # The CSRF token is per person.
    other = c.get("/api/me", headers=hdr(email="carol@example.org")).json()["csrf_token"]
    assert other != token


def test_header_mode_ignores_a_proxys_own_authorization_header(header_org):
    """oauth2-proxy can pass its access token as Authorization: Bearer; the
    identity header still decides, and a PAT still wins over both."""
    c = header_org.client()
    r = c.get("/api/me", headers={**hdr(), "Authorization": "Bearer eyJhbGciOi.proxy.token"})
    assert r.status_code == 200 and r.json()["via"] == "header"
    assert c.get("/api/me", headers={**hdr(secret="wrong"), "Authorization": "Bearer x"}).status_code == 401
    assert c.get("/api/me", headers={**hdr(), "Authorization": "Bearer acadus_pat_000000000000_" + "x" * 43}).status_code == 401


def test_header_mode_refuses_to_start_without_its_secret(tmp_path, db_url, server_env, monkeypatch):
    monkeypatch.delenv("ACADUS_PROXY_SECRET")
    with pytest.raises(KBError, match="proxy secret"):
        build_org(make_cfg(tmp_path, db_url, mode="header"))


# OIDC ------------------------------------------------------------------------------------------

@pytest.fixture
def issuer():
    fake = FakeIssuer().start()
    yield fake
    fake.stop()


@pytest.fixture
def oidc_org(tmp_path, db_url, server_env, issuer, monkeypatch):
    monkeypatch.setenv("ACADUS_OIDC_CLIENT_SECRET", issuer.client_secret)
    o = build_org(make_cfg(tmp_path, db_url, mode="oidc", auth={"oidc": {
        "issuer": issuer.issuer, "client_id": issuer.client_id, "domain_claim": "hd"}}))
    yield o
    o.db.dispose()


def begin(o, next_path=None):
    c = o.client()
    r = c.get("/auth/login" + (f"?next={next_path}" if next_path else ""))
    assert r.status_code == 302, r.text
    return c, r.headers["location"]


def authorize(location):
    r = requests.get(location, allow_redirects=False, timeout=5)
    assert r.status_code == 302
    back = urlsplit(r.headers["location"])
    return back.path + "?" + back.query


def sign_in(o, next_path=None):
    c, loc = begin(o, next_path)
    return c, c.get(authorize(loc))


def test_oidc_sign_in_with_pkce(oidc_org, issuer):
    c, loc = begin(oidc_org, "/kb/hall/")
    q = {k: v[0] for k, v in parse_qs(urlsplit(loc).query).items()}
    assert q["code_challenge_method"] == "S256" and len(q["code_challenge"]) >= 43
    assert q["redirect_uri"] == "http://testserver/auth/callback" and q["scope"] == "openid email profile"
    assert q["state"] and q["nonce"] and q["hd"] == "example.org" and q["response_type"] == "code"
    flow = c.cookies.get("acadus_oidc")
    assert flow and q["state"] not in flow and q["nonce"] not in flow, "the flow cookie is encoded and signed"
    r = c.get(authorize(loc))
    assert r.status_code == 303 and r.headers["location"] == "/kb/hall/"
    cleared = [h for h in r.headers.get_list("set-cookie") if h.startswith("acadus_oidc=")]
    assert cleared and "Max-Age=0" in cleared[0], "the flow cookie is single use"
    me = c.get("/api/me").json()
    assert me["email"] == "alice@example.org" and me["via"] == "session" and me["name"] == "Alice Example"
    req = issuer.token_requests[-1]
    assert req["form"]["code_verifier"] and req["auth"].startswith("Basic ") and "client_secret" not in req["form"]
    assert any(a["action"] == "login" and a["target"] == "alice@example.org" for a in oidc_org.admin.list_audit())


def test_oidc_wrong_state(oidc_org):
    c, loc = begin(oidc_org)
    back = authorize(loc)
    path, query = back.split("?", 1)
    q = {k: v[0] for k, v in parse_qs(query).items()}
    r = c.get(path, params={"code": q["code"], "state": q["state"] + "x"})
    assert r.status_code == 400 and c.get("/api/me").status_code == 401
    r = c.get(path, params={"code": q["code"]})
    assert r.status_code == 400


def test_oidc_replayed_callback_and_replayed_code(oidc_org):
    c, loc = begin(oidc_org)
    back = authorize(loc)
    flow = c.cookies.get("acadus_oidc")
    assert c.get(back).status_code == 303
    # The same response again, flow cookie and all (captured from the victim's browser).
    replay = oidc_org.client(cookies={"acadus_oidc": flow})
    r = replay.get(back)
    assert r.status_code == 400 and "already used" in r.text
    # The stolen code injected into a fresh flow: the issuer refuses it (once only, and the PKCE verifier differs).
    c2, loc2 = begin(oidc_org)
    q2 = {k: v[0] for k, v in parse_qs(urlsplit(authorize(loc2)).query).items()}
    old_code = parse_qs(back.split("?", 1)[1])["code"][0]
    r = c2.get("/auth/callback", params={"code": old_code, "state": q2["state"]})
    assert r.status_code == 401 and c2.get("/api/me").status_code == 401


def test_oidc_callback_without_the_flow_cookie(oidc_org):
    _, loc = begin(oidc_org)
    back = authorize(loc)
    assert oidc_org.client().get(back).status_code == 400
    forged = oidc_org.client(cookies={"acadus_oidc": "eyJzIjoiYSJ9.forged"})
    assert forged.get(back).status_code == 400


def test_oidc_expired_flow_cookie(oidc_org, monkeypatch):
    c, loc = begin(oidc_org)
    back = authorize(loc)
    real = time.time
    monkeypatch.setattr("acadus_kb.server.oidc.time.time", lambda: real() + 3600)
    assert c.get(back).status_code == 400


@pytest.mark.parametrize("claims,drop,status", [
    ({"aud": "someone-else"}, (), 401),
    ({"aud": ["acadus-test", "other"], "azp": "other"}, (), 401),
    ({"exp": int(time.time()) - 3600}, (), 401),
    ({"iat": int(time.time()) + 3600}, (), 401),
    ({"email_verified": False}, (), 403),
    ({"email_verified": "false"}, (), 403),
    ({}, ("email_verified",), 403),
    ({"hd": "elsewhere.net"}, (), 403),
    ({}, ("hd",), 403),
    ({"email": "alice@elsewhere.net"}, (), 403),
    ({"iss": "http://127.0.0.1:1/other"}, (), 401),
    ({"nonce": "not-the-nonce"}, (), 401),
    ({}, ("nonce",), 401),
    ({}, ("exp",), 401),
], ids=["wrong-aud", "wrong-azp", "expired", "future-iat", "unverified", "unverified-string", "no-email-verified",
        "wrong-hd", "no-hd", "email-domain", "wrong-iss", "wrong-nonce", "no-nonce", "no-exp"])
def test_oidc_id_token_checks(oidc_org, issuer, claims, drop, status):
    issuer.claims, issuer.drop_claims = claims, set(drop)
    c, r = sign_in(oidc_org)
    assert r.status_code == status, r.text
    assert c.get("/api/me").status_code == 401
    with oidc_org.db.read() as con:
        assert con.execute(sa.select(sa.func.count()).select_from(D.sessions)).scalar() == 0


def test_oidc_provider_error_and_discovery_checks(oidc_org, issuer):
    c, _ = begin(oidc_org)
    assert c.get("/auth/callback", params={"error": "access_denied"}).status_code == 401
    issuer.issuer_override = "https://other.example"
    oidc_org.srv.oidc._discovery = None
    assert oidc_org.client().get("/auth/login").status_code == 502


def test_oidc_config_rules(tmp_path, db_url, server_env, monkeypatch):
    base = {"auth": {"oidc": {"issuer": "http://idp.example.org", "client_id": "x"}}}
    with pytest.raises(KBError, match="https"):
        make_cfg(tmp_path, db_url, mode="oidc", **base)
    with pytest.raises(KBError, match="allowed_domains"):
        make_cfg(tmp_path, db_url, mode="oidc", server={"allowed_domains": []},
                 auth={"oidc": {"issuer": "https://idp.example.org", "client_id": "x"}})
    cfg = make_cfg(tmp_path, db_url, mode="oidc", auth={"oidc": {"issuer": "https://idp.example.org", "client_id": "x"}})
    with pytest.raises(KBError, match="client secret"):
        C.check_secrets(cfg)
    monkeypatch.setenv("ACADUS_OIDC_CLIENT_SECRET", "x")
    monkeypatch.delenv("ACADUS_SESSION_SECRET")
    with pytest.raises(KBError, match="session signing key"):
        C.check_secrets(cfg)
    monkeypatch.setenv("ACADUS_SESSION_SECRET", "short")
    with pytest.raises(KBError, match="too short"):
        C.check_secrets(cfg)
    with pytest.raises(KBError, match="auth.mode"):
        make_cfg(tmp_path, db_url, mode="magic")


def test_oidc_logout_and_a_second_login_mint_new_sessions(oidc_org):
    c, _ = sign_in(oidc_org)
    first = c.cookies.get("acadus_session")
    assert c.post("/auth/logout", headers={"X-CSRF-Token": csrf(c)}).status_code == 200
    assert oidc_org.client(cookies={"acadus_session": first}).get("/api/me").status_code == 401
    c2, _ = sign_in(oidc_org)
    assert c2.cookies.get("acadus_session") != first


# Personal access tokens -----------------------------------------------------------------------

def test_pat_format_and_storage(org):
    org.admin.add_user("test", BOB)
    a = org.admin.create_token("test", BOB, "one")
    b = org.admin.create_token("test", BOB, "two")
    m = AU.PAT_RE.match(a["token"])
    assert m and a["token"].startswith("acadus_pat_") and a["prefix"] == f"acadus_pat_{m.group(1)}_"
    with org.db.read() as con:
        rows = [dict(r._mapping) for r in con.execute(sa.select(D.tokens))]
    dump = json.dumps(rows)
    for t in (a, b):
        secret = AU.PAT_RE.match(t["token"]).group(2)
        assert secret not in dump and t["token"] not in dump
        assert hashlib.sha256(secret.encode()).hexdigest() not in dump, "the hash is salted"
    assert rows[0]["salt"] != rows[1]["salt"]
    listed = org.admin.list_tokens(BOB)
    assert all("hash" not in t and "salt" not in t and "token" not in t for t in listed)


def test_pat_failures_all_look_the_same(org):
    good = org.pat(BOB)
    tid = AU.PAT_RE.match(good).group(1)
    secret = AU.PAT_RE.match(good).group(2)
    revoked = org.admin.create_token("test", BOB, "r")
    org.admin.revoke_token("test", revoked["id"])
    expired = org.admin.create_token("test", BOB, "e")
    with org.db.tx() as con:
        con.execute(D.tokens.update().where(D.tokens.c.id == expired["id"]).values(expires_at="2001-01-01T00:00:00Z"))
    bad = [f"acadus_pat_{tid}_{secret[:-1]}{'A' if secret[-1] != 'A' else 'B'}",   # right id, wrong secret
           f"acadus_pat_{'0' * 12}_{secret}",                                       # unknown id
           f"acadus_pat_{tid}_",                                                     # no secret
           f"acadus_pat_{tid}",                                                      # prefix only
           "acadus_pat_", revoked["token"], expired["token"], good + "x", good.upper()]
    answers = set()
    for t in bad:
        r = org.client().get("/api/me", headers={"Authorization": f"Bearer {t}"})
        answers.add((r.status_code, r.text))
    assert answers == {(401, json.dumps({"error": "invalid token"}, separators=(",", ":")))}
    assert org.client().get("/api/me", headers={"Authorization": f"Bearer {good}"}).status_code == 200


def test_unknown_pat_ids_still_compare_a_hash(org, monkeypatch):
    """Timing: an unknown id costs the same hash and compare as a wrong secret."""
    org.pat(BOB)
    calls = []
    real = AU.hmac.compare_digest
    monkeypatch.setattr(AU.hmac, "compare_digest", lambda a, b: calls.append(1) or real(a, b))
    org.client().get("/api/me", headers={"Authorization": f"Bearer acadus_pat_{'f' * 12}_{'x' * 43}"})
    assert calls, "an unknown token id must still run the constant-time compare"


def test_pat_last_used_and_expiry_bounds(org):
    t = org.pat(BOB)
    assert org.admin.list_tokens(BOB)[0]["last_used_at"] is None
    org.client().get("/api/me", headers={"Authorization": f"Bearer {t}"})
    assert org.admin.list_tokens(BOB)[0]["last_used_at"]
    with pytest.raises(KBError, match="days"):
        org.admin.create_token("test", BOB, "x", expires_days=0)
    with pytest.raises(KBError, match="days"):
        org.admin.create_token("test", BOB, "x", expires_days=10_000)


def test_each_user_manages_their_own_tokens(org):
    bob, carol = org.as_user(BOB), org.as_user("carol@example.org")
    root = org.root()
    created = root.post("/api/tokens", json={"name": "root-cli", "read_only": True, "expires_days": 7}).json()
    assert created["read_only"] and created["token"].startswith("acadus_pat_")
    bob_tokens = bob.get("/api/tokens").json()["tokens"]
    assert {t["user"] for t in bob_tokens} == {BOB}
    assert {t["user"] for t in bob.get("/api/tokens?all=1").json()["tokens"]} == {BOB}, "only admins see all"
    assert len({t["user"] for t in root.get("/api/tokens?all=1").json()["tokens"]}) == 3
    assert carol.delete(f"/api/tokens/{bob_tokens[0]['id']}").status_code == 404
    assert bob.get("/api/me").status_code == 200
    assert root.delete(f"/api/tokens/{bob_tokens[0]['id']}").status_code == 200
    assert bob.get("/api/me").status_code == 401, "a revoked token stops working on the next request"
    assert any(a["action"] == "token.revoke" for a in org.admin.list_audit())


def test_a_token_cannot_mint_tokens(org):
    assert org.as_user(BOB).post("/api/tokens", json={"name": "child"}).status_code == 403


def test_narrowing_allowed_domains_locks_out_existing_tokens_and_sessions(org):
    c = org.as_user(BOB)
    browser = org.client()
    org.admin.add_user("test", "carol@example.org")
    with org.db.tx() as con:
        value, _ = AU.create_session(con, org.cfg, org.srv.signer, AU.find_user(con, "carol@example.org"))
    browser.cookies.set("acadus_session", value)
    assert c.get("/api/me").status_code == 200 and browser.get("/api/me").status_code == 200
    org.cfg.allowed_domains = ["other.example"]
    assert c.get("/api/me").status_code == 403 and browser.get("/api/me").status_code == 403
    org.cfg.allowed_domains = ["example.org"]
    assert c.get("/api/me").status_code == 200 and browser.get("/api/me").status_code == 200


def test_deleting_a_user_ends_their_tokens_and_sessions(org):
    c = org.as_user(BOB)
    org.admin.delete_user(None, "test", BOB)
    assert c.get("/api/me").status_code == 401


def test_pat_in_a_signed_cookie_slot_is_not_a_session(org):
    t = org.pat(BOB)
    assert org.client(cookies={"acadus_session": t}).get("/api/me").status_code == 401
    assert SESSION_SECRET not in json.dumps(org.root().get("/api/me").json())
