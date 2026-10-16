"""OpenID Connect sign-in: the authorization code flow with PKCE.

`/auth/login` creates a random `state`, `nonce`, and PKCE verifier, puts
them (with where to go afterwards) in a short-lived cookie signed for this
purpose, and redirects to the provider. `/auth/callback` checks the
returned `state` against the cookie, records it as used (a second use is a
replay and fails), exchanges the code at the token endpoint with the client
secret and the verifier, and checks the ID token.

The ID token comes straight from the token endpoint over TLS, so OIDC Core
3.1.3.7 allows validating the issuer through TLS in place of the token's
signature; no JWT library is needed. The checks are `iss`, `aud` (and
`azp` when there are several audiences), `exp`, `iat`, `nonce`,
`email_verified`, and, when `domain_claim` is set (`hd` for Google), that
claim against `allowed_domains`."""
from __future__ import annotations

import base64
import hashlib
import json
import secrets
import threading
import time
from urllib.parse import urlencode, urlsplit

import requests
import sqlalchemy as sa

from ..util import now_utc
from . import db as D
from .auth import AuthError, b64d, b64e, normalize_email, same, sha256_hex
from .config import check_endpoint_url

FLOW_COOKIE = "acadus_oidc"
FLOW_SECONDS = 600
CLOCK_SKEW_S = 120
DISCOVERY_TTL_S = 3600
HTTP_TIMEOUT_S = 15


def safe_next(value: str | None) -> str:
    """Where to send the browser after login: a path on this server only.
    Anything with a scheme, a host, a protocol-relative `//`, a backslash
    (which some browsers read as a slash), or a control character becomes `/`."""
    if not value or not value.startswith("/") or value.startswith("//") or "\\" in value:
        return "/"
    if any(ord(c) < 32 or ord(c) == 127 for c in value):
        return "/"
    parts = urlsplit(value)
    if parts.scheme or parts.netloc:
        return "/"
    return value[:1000]


def pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(48)
    challenge = b64e(hashlib.sha256(verifier.encode("ascii")).digest())
    return verifier, challenge


def decode_jwt_claims(token: str) -> dict:
    parts = (token or "").split(".")
    if len(parts) != 3:
        raise AuthError(401, "the provider returned a malformed ID token")
    try:
        claims = json.loads(b64d(parts[1]))
    except ValueError:
        raise AuthError(401, "the provider returned a malformed ID token")
    if not isinstance(claims, dict):
        raise AuthError(401, "the provider returned a malformed ID token")
    return claims


class OIDC:
    def __init__(self, cfg, db: D.DB, signer):
        self.cfg = cfg
        self.oc = cfg.oidc
        self.db = db
        self.signer = signer
        self._discovery: dict | None = None
        self._discovered_at = 0.0
        self._lock = threading.Lock()

    @property
    def redirect_uri(self) -> str:
        return self.cfg.public_base_url + self.oc.redirect_path

    def discovery(self) -> dict:
        with self._lock:
            if self._discovery and time.time() - self._discovered_at < DISCOVERY_TTL_S:
                return self._discovery
            url = self.oc.issuer + "/.well-known/openid-configuration"
            try:
                r = requests.get(url, timeout=HTTP_TIMEOUT_S)
                r.raise_for_status()
                doc = r.json()
            except (requests.RequestException, ValueError) as e:
                raise AuthError(502, f"could not read the OIDC discovery document: {type(e).__name__}")
            if doc.get("issuer", "").rstrip("/") != self.oc.issuer:
                raise AuthError(502, "the OIDC discovery document names a different issuer")
            for key in ("authorization_endpoint", "token_endpoint"):
                try:
                    check_endpoint_url(str(doc.get(key) or ""), key)
                except Exception:
                    raise AuthError(502, f"the OIDC discovery document has no usable {key}")
            self._discovery, self._discovered_at = doc, time.time()
            return doc

    # Step 1 --------------------------------------------------------------------------------------
    def start(self, next_path: str | None) -> tuple[str, str]:
        """(authorization URL, signed flow cookie value)."""
        doc = self.discovery()
        state, nonce = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        verifier, challenge = pkce_pair()
        flow = {"s": state, "n": nonce, "v": verifier, "next": safe_next(next_path), "exp": int(time.time()) + FLOW_SECONDS}
        params = {"response_type": "code", "client_id": self.oc.client_id, "redirect_uri": self.redirect_uri,
                  "scope": self.oc.scopes, "state": state, "nonce": nonce, "code_challenge": challenge,
                  "code_challenge_method": "S256"}
        if self.oc.domain_claim == "hd" and len(self.cfg.allowed_domains) == 1 and self.cfg.allowed_domains[0] != "*":
            params["hd"] = self.cfg.allowed_domains[0]   # a hint to Google's account chooser; the claim is still checked
        sep = "&" if "?" in doc["authorization_endpoint"] else "?"
        return doc["authorization_endpoint"] + sep + urlencode(params), self.signer.sign_json("oidc-flow", flow)

    # Step 2 --------------------------------------------------------------------------------------
    def finish(self, query: dict, flow_cookie: str | None) -> dict:
        """Checks the callback and returns {"email", "name", "next"}."""
        if query.get("error"):
            raise AuthError(401, f"the provider refused the sign-in: {str(query.get('error'))[:80]}")
        flow = self.signer.unsign_json("oidc-flow", flow_cookie)
        if flow is None:
            raise AuthError(400, "the sign-in expired or was started in another browser; sign in again")
        if not isinstance(flow.get("exp"), int) or flow["exp"] < time.time():
            raise AuthError(400, "the sign-in expired; sign in again")
        state, code = query.get("state"), query.get("code")
        if not same(state, flow.get("s")):
            raise AuthError(400, "the sign-in state does not match; sign in again")
        if not code:
            raise AuthError(400, "the provider sent no authorization code")
        self._consume_state(state)
        claims = self._exchange(code, flow["v"])
        email = self._check_claims(claims, flow["n"])
        return {"email": email, "name": str(claims.get("name") or "")[:200], "next": safe_next(flow.get("next"))}

    def _consume_state(self, state: str) -> None:
        h = sha256_hex(state)
        try:
            with self.db.tx() as con:
                con.execute(D.oidc_states.delete().where(D.oidc_states.c.expires_at < now_utc()))
                con.execute(D.oidc_states.insert().values(state_hash=h, expires_at=D.iso_in(seconds=FLOW_SECONDS * 2)))
        except sa.exc.IntegrityError:
            raise AuthError(400, "this sign-in response was already used")

    def _exchange(self, code: str, verifier: str) -> dict:
        doc = self.discovery()
        secret = self.cfg.secret(self.oc.client_secret_env)
        if not secret:
            raise AuthError(500, "the OIDC client secret is not configured")
        data = {"grant_type": "authorization_code", "code": code, "redirect_uri": self.redirect_uri,
                "client_id": self.oc.client_id, "code_verifier": verifier}
        headers = {"Accept": "application/json"}
        methods = doc.get("token_endpoint_auth_methods_supported") or ["client_secret_basic"]
        if "client_secret_basic" in methods or "client_secret_post" not in methods:
            basic = base64.b64encode(f"{_form(self.oc.client_id)}:{_form(secret)}".encode()).decode()
            headers["Authorization"] = f"Basic {basic}"
        else:
            data["client_secret"] = secret
        try:
            r = requests.post(doc["token_endpoint"], timeout=HTTP_TIMEOUT_S, allow_redirects=False,
                              headers=headers, data=data)
        except requests.RequestException as e:
            raise AuthError(502, f"could not reach the token endpoint: {type(e).__name__}")
        if r.status_code != 200:
            try:
                err = str(r.json().get("error") or "")[:80]
            except ValueError:
                err = ""
            raise AuthError(401, f"the token endpoint refused the code ({r.status_code}{', ' + err if err else ''})")
        try:
            body = r.json()
        except ValueError:
            raise AuthError(502, "the token endpoint did not return JSON")
        return decode_jwt_claims(str(body.get("id_token") or ""))

    def _check_claims(self, c: dict, nonce: str) -> str:
        now = time.time()
        if str(c.get("iss") or "").rstrip("/") != self.oc.issuer:
            raise AuthError(401, "the ID token is from another issuer")
        aud = c.get("aud")
        auds = aud if isinstance(aud, list) else [aud]
        if self.oc.client_id not in auds:
            raise AuthError(401, "the ID token is for another client")
        if len(auds) > 1 and c.get("azp") != self.oc.client_id:
            raise AuthError(401, "the ID token is for another client")
        exp, iat = c.get("exp"), c.get("iat")
        if not isinstance(exp, (int, float)) or exp + CLOCK_SKEW_S < now:
            raise AuthError(401, "the ID token has expired")
        if isinstance(iat, (int, float)) and iat - CLOCK_SKEW_S > now:
            raise AuthError(401, "the ID token is issued in the future")
        if not same(c.get("nonce") if isinstance(c.get("nonce"), str) else None, nonce):
            raise AuthError(401, "the ID token nonce does not match this sign-in")
        if c.get("email_verified") not in (True, "true"):
            raise AuthError(403, "the provider has not verified this email address")
        email = normalize_email(str(c.get("email") or ""))
        allowed = self.cfg.allowed_domains
        if self.oc.domain_claim:
            hd = str(c.get(self.oc.domain_claim) or "").lower()
            if "*" not in allowed and hd not in {d.lower() for d in allowed}:
                raise AuthError(403, "this account's organization may not use this server")
        if not self.cfg.domain_allowed(email):
            raise AuthError(403, "this email domain may not use this server")
        return email


def _form(value: str) -> str:
    """RFC 6749 2.3.1: client credentials in basic auth are form-encoded first."""
    from urllib.parse import quote_plus
    return quote_plus(value)
