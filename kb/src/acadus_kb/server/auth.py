"""Who is asking: browser sessions, CSRF tokens, personal access tokens, and
the identity header, with only `hmac`, `hashlib`, and `secrets`.

A request is identified, in this order, by:

1. `Authorization: Bearer ...`: a personal access token (`acadus_pat_...`,
   every mode) or, in `token` mode, the bootstrap admin token. A bearer
   header that does not check out is a 401; it never falls back to a
   cookie, so a broken token is noticed.
2. The session cookie (`oidc` and `token` modes), set after login.
3. In `header` mode, the identity header, trusted only when the proxy
   secret header matches (compared in constant time).

Cookies and the identity header are ambient: a browser or a proxy attaches
them to any request, including one another site triggers. So a request
identified by them must carry the CSRF token (`X-CSRF-Token`, or a `csrf`
form field) on every state-changing method. A bearer token is never
ambient and needs none.

Sessions live in the database under the SHA-256 of their id, so logging out
or deleting a user ends them at once, and a database dump holds no usable
session. The cookie carries the id signed with HMAC-SHA256 under the
session key. A new session id is minted at every login (a session id
planted before login is never promoted), and its cookie is HttpOnly and
SameSite=Lax: Lax because the OIDC provider sends the browser back to
`/auth/callback` with a top-level cross-site redirect, and a Strict cookie
would not come with it. Lax still keeps the cookie off cross-site POSTs,
and the CSRF token covers the rest.

PATs are `acadus_pat_<12 hex id>_<secret>`. The id finds the row; only a
salted SHA-256 of the secret is stored. Unknown ids, wrong secrets, revoked,
and expired tokens all give the same 401 with the same message, and an
unknown id still computes and compares a hash, so neither the answer nor
its timing tells whether an id exists."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
import time
from dataclasses import dataclass

import sqlalchemy as sa

from ..kb import KBError
from ..personal import user_email
from ..util import now_utc
from . import db as D

PAT_PREFIX = "acadus_pat_"
PAT_RE = re.compile(r"^acadus_pat_([0-9a-f]{12})_([A-Za-z0-9_-]{32,64})$")
UNSAFE_METHODS = ("POST", "PUT", "PATCH", "DELETE")
LAST_USED_EVERY_S = 60
LAST_SEEN_EVERY_S = 60
EMAIL_MAX = 320                # RFC 5321's limit, and the users.email column
_DUMMY_SALT = bytes(16)


class AuthError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


@dataclass
class Identity:
    user: dict
    admin: bool
    via: str                       # session | pat | header | token
    token: dict | None = None      # the PAT row, for scope and read-only checks
    csrf: str | None = None        # the CSRF token an unsafe request must carry, if ambient
    session_id: int | None = None

    @property
    def email(self) -> str:
        return self.user["email"]

    @property
    def kb_scope(self) -> int | None:
        return self.token["kb_id"] if self.token else None

    @property
    def read_only(self) -> bool:
        return bool(self.token and self.token["read_only"])

    @property
    def ambient(self) -> bool:
        return self.via in ("session", "header")


# Signing -----------------------------------------------------------------------------------

def b64e(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def b64d(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


class Signer:
    """HMAC-SHA256 signatures bound to a purpose, so a value signed as one
    thing (an OIDC flow cookie) is never accepted as another (a session)."""

    def __init__(self, key: bytes):
        self.key = key

    def _mac(self, purpose: str, value: str) -> str:
        return b64e(hmac.new(self.key, f"{purpose}|{value}".encode(), hashlib.sha256).digest())

    def sign(self, purpose: str, value: str) -> str:
        return f"{value}.{self._mac(purpose, value)}"

    def unsign(self, purpose: str, signed: str | None) -> str | None:
        if not signed or "." not in signed:
            return None
        value, mac = signed.rsplit(".", 1)
        return value if hmac.compare_digest(mac.encode(), self._mac(purpose, value).encode()) else None

    def sign_json(self, purpose: str, data: dict) -> str:
        return self.sign(purpose, b64e(json.dumps(data, separators=(",", ":")).encode()))

    def unsign_json(self, purpose: str, signed: str | None) -> dict | None:
        value = self.unsign(purpose, signed)
        if value is None:
            return None
        try:
            data = json.loads(b64d(value))
        except ValueError:
            return None
        return data if isinstance(data, dict) else None

    def derive(self, purpose: str, value: str) -> str:
        return hmac.new(self.key, f"derive|{purpose}|{value}".encode(), hashlib.sha256).hexdigest()


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def same(a: str | None, b: str | None) -> bool:
    """Constant-time equality for secrets; None never matches."""
    if a is None or b is None:
        return False
    return hmac.compare_digest(a.encode(), b.encode())


# Users -------------------------------------------------------------------------------------

def normalize_email(email: str) -> str:
    if not isinstance(email, str) or len(email) > EMAIL_MAX:
        raise AuthError(400, f"an email address has at most {EMAIL_MAX} characters")
    try:
        email = user_email(email) or ""
    except KBError:
        raise AuthError(400, f"not an email address: {email[:80]!r}")
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+|[^@\s]+@localhost", email):
        raise AuthError(400, f"not an email address: {email!r}")
    return email


def find_user(con, email: str) -> dict | None:
    return D.row_dict(con.execute(sa.select(D.users).where(D.users.c.email == email.lower())).first())


def ensure_user(con, email: str, name: str = "", actor: str | None = None, login: bool = False) -> dict:
    """The users row for `email`, created on first sight (first SSO login,
    first proxied request)."""
    user = find_user(con, email)
    if user is None:
        con.execute(D.users.insert().values(email=email, name=name[:200], admin=False, created_at=now_utc(),
                                            last_login_at=now_utc() if login else None))
        D.audit_row(con, actor or email, "user.create", email, via="first login" if login else "admin")
        user = find_user(con, email)
    elif login:
        values = {"last_login_at": now_utc()}
        if name and not user["name"]:
            values["name"] = name[:200]
        con.execute(D.users.update().where(D.users.c.id == user["id"]).values(**values))
        user = {**user, **values}
    return user


# Sessions ----------------------------------------------------------------------------------

def session_cookie_name(cfg) -> str:
    # __Host- cookies must be Secure, host-only, and Path=/; browsers enforce it.
    return "__Host-acadus_session" if cfg.secure_cookies else "acadus_session"


def create_session(con, cfg, signer: Signer, user: dict) -> tuple[str, str]:
    """(signed cookie value, CSRF token) for a fresh session."""
    sid = secrets.token_urlsafe(32)
    csrf = secrets.token_urlsafe(24)
    con.execute(D.sessions.insert().values(sid_hash=sha256_hex(sid), user_id=user["id"], csrf=csrf, created_at=now_utc(),
                                           expires_at=D.iso_in(hours=cfg.session_hours)))
    return signer.sign("session", sid), csrf


def end_session(con, signer: Signer, cookie: str | None) -> None:
    sid = signer.unsign("session", cookie)
    if sid:
        con.execute(D.sessions.delete().where(D.sessions.c.sid_hash == sha256_hex(sid)))


def purge_expired(con) -> None:
    now = now_utc()
    con.execute(D.sessions.delete().where(D.sessions.c.expires_at < now))
    con.execute(D.oidc_states.delete().where(D.oidc_states.c.expires_at < now))


# Personal access tokens -----------------------------------------------------------------------

def _pat_hash(salt: bytes, secret: str) -> str:
    return hashlib.sha256(salt + secret.encode()).hexdigest()


def mint_pat(con, user: dict, name: str, kb_id: int | None, read_only: bool, expires_at: str | None) -> tuple[str, dict]:
    """A new token; the plaintext is returned once and never stored."""
    for _ in range(5):
        token_id = secrets.token_hex(6)
        if con.execute(sa.select(D.tokens.c.id).where(D.tokens.c.token_id == token_id)).first() is None:
            break
    secret = secrets.token_urlsafe(32)
    salt = secrets.token_bytes(16)
    con.execute(D.tokens.insert().values(token_id=token_id, user_id=user["id"], name=name[:200], salt=salt.hex(),
                                         hash=_pat_hash(salt, secret), kb_id=kb_id, read_only=bool(read_only),
                                         expires_at=expires_at, created_at=now_utc()))
    row = D.row_dict(con.execute(sa.select(D.tokens).where(D.tokens.c.token_id == token_id)).first())
    return f"{PAT_PREFIX}{token_id}_{secret}", row


def check_pat(con, presented: str) -> tuple[dict, dict] | None:
    """(token row, user row) for a valid, live token, else None. Every failure
    looks the same from outside."""
    m = PAT_RE.match(presented or "")
    token_id, secret = (m.group(1), m.group(2)) if m else ("", presented or "")
    row = D.row_dict(con.execute(sa.select(D.tokens).where(D.tokens.c.token_id == token_id)).first()) if m else None
    salt = bytes.fromhex(row["salt"]) if row else _DUMMY_SALT
    expected = row["hash"] if row else "0" * 64
    ok = hmac.compare_digest(_pat_hash(salt, secret).encode(), expected.encode())
    if not (ok and row) or row["revoked_at"] or (row["expires_at"] and row["expires_at"] <= now_utc()):
        return None
    user = D.row_dict(con.execute(sa.select(D.users).where(D.users.c.id == row["user_id"])).first())
    return (row, user) if user else None


def token_public(row: dict, email: str | None = None, kb_slug: str | None = None) -> dict:
    """A token as the API shows it: never the hash or the salt."""
    out = {"id": row["id"], "prefix": f"{PAT_PREFIX}{row['token_id']}_", "name": row["name"], "kb": kb_slug,
           "read_only": bool(row["read_only"]), "expires_at": row["expires_at"], "created_at": row["created_at"],
           "last_used_at": row["last_used_at"], "revoked_at": row["revoked_at"]}
    if email is not None:
        out["user"] = email
    return out


# The authenticator ------------------------------------------------------------------------------

class Authenticator:
    def __init__(self, cfg, db: D.DB, signer: Signer):
        self.cfg = cfg
        self.db = db
        self.signer = signer
        self.proxy_secret = cfg.secret(cfg.proxy_secret_env) if cfg.mode == "header" else None
        self.bootstrap = cfg.secret(cfg.token_env) if cfg.mode == "token" else None

    def is_admin(self, user: dict) -> bool:
        if self.cfg.mode == "token" and user["email"] == self.cfg.token_user:
            return True
        return bool(user["admin"]) or self.cfg.is_admin_email(user["email"])

    def _allowed(self, user: dict) -> None:
        """The domain rule holds on every request, so narrowing
        `allowed_domains` locks out existing accounts and their tokens too."""
        if self.cfg.mode == "token" and user["email"] == self.cfg.token_user:
            return
        if self.cfg.allowed_domains and not self.cfg.domain_allowed(user["email"]):
            raise AuthError(403, "this email domain may not use this server")

    def _one(self, request, name: str) -> str | None:
        """A header that must appear at most once: with two copies, which one
        a proxy set and which one a client sent cannot be told apart."""
        values = request.headers.getlist(name)
        if len(values) > 1:
            raise AuthError(400, f"more than one {name} header")
        return values[0] if values else None

    def identify(self, request) -> Identity:
        auth = self._one(request, "authorization")
        if auth is not None and not (self.cfg.mode == "header" and PAT_PREFIX not in auth):
            # In header mode only a PAT is a bearer credential; a proxy may add
            # its own Authorization header, and the identity header decides.
            return self._bearer(auth)
        if self.cfg.mode in ("oidc", "token"):
            ident = self._session(request.cookies.get(session_cookie_name(self.cfg)))
            if ident is not None:
                return ident
        if self.cfg.mode == "header":
            return self._header(request)
        raise AuthError(401, "sign in first")

    def _bearer(self, header: str) -> Identity:
        scheme, _, value = header.partition(" ")
        value = value.strip()
        if scheme.lower() != "bearer" or not value:
            raise AuthError(401, "invalid token")
        if value.startswith(PAT_PREFIX):
            with self.db.read() as con:
                found = check_pat(con, value)
            if found is None:
                raise AuthError(401, "invalid token")
            row, user = found
            self._allowed(user)
            if not row["last_used_at"] or row["last_used_at"] < D.iso_in(seconds=-LAST_USED_EVERY_S):
                with self.db.tx() as con:
                    con.execute(D.tokens.update().where(D.tokens.c.id == row["id"]).values(last_used_at=now_utc()))
            return Identity(user=user, admin=self.is_admin(user), via="pat", token=row)
        if self.bootstrap is not None and same(value, self.bootstrap):
            with self.db.tx() as con:
                user = ensure_user(con, self.cfg.token_user, "bootstrap admin", actor="system")
            return Identity(user=user, admin=True, via="token")
        # Compare against something anyway, so a wrong bootstrap token costs the same.
        same(value, secrets.token_urlsafe(24))
        raise AuthError(401, "invalid token")

    def _session(self, cookie: str | None) -> Identity | None:
        sid = self.signer.unsign("session", cookie)
        if sid is None:
            return None
        with self.db.read() as con:
            row = con.execute(sa.select(D.sessions).where(D.sessions.c.sid_hash == sha256_hex(sid))).first()
            if row is None or row.expires_at <= now_utc():
                return None
            user = D.row_dict(con.execute(sa.select(D.users).where(D.users.c.id == row.user_id)).first())
        if user is None:
            return None
        self._allowed(user)
        return Identity(user=user, admin=self.is_admin(user), via="session", csrf=row.csrf, session_id=row.id)

    def _header(self, request) -> Identity:
        given = self._one(request, self.cfg.proxy_secret_header)
        if not same(given, self.proxy_secret):
            raise AuthError(401, "request did not come through the authenticating proxy")
        raw = (self._one(request, self.cfg.identity_header) or "").strip()
        if not raw:
            raise AuthError(401, f"no {self.cfg.identity_header} header")
        email = normalize_email(raw)
        if not self.cfg.domain_allowed(email):
            raise AuthError(403, "this email domain may not use this server")
        # A read transaction per request; a write only for a new person, or to
        # record when they were last seen, at most once a minute.
        with self.db.read() as con:
            user = find_user(con, email)
        if user is None:
            try:
                with self.db.tx() as con:
                    user = ensure_user(con, email, actor=email, login=True)
            except sa.exc.IntegrityError:   # a parallel first request created the account
                with self.db.read() as con:
                    user = find_user(con, email)
        elif not user["last_login_at"] or user["last_login_at"] < D.iso_in(seconds=-LAST_SEEN_EVERY_S):
            with self.db.tx() as con:
                con.execute(D.users.update().where(D.users.c.id == user["id"]).values(last_login_at=now_utc()))
        return Identity(user=user, admin=self.is_admin(user), via="header", csrf=self.signer.derive("csrf", email))


def check_csrf(ident: Identity, request, form_value: str | None = None) -> None:
    if request.method not in UNSAFE_METHODS or not ident.ambient:
        return
    given = request.headers.get("x-csrf-token") or form_value
    if not same(given, ident.csrf):
        raise AuthError(403, "missing or wrong CSRF token (send the csrf_token from /api/me as X-CSRF-Token)")


def now_s() -> int:
    return int(time.time())
