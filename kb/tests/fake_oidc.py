"""A local OpenID Connect issuer on the standard library's HTTP server: a
discovery document, an authorize endpoint that redirects straight back with
a code (as if the person had signed in), and a token endpoint that checks
the client secret, the redirect URI, and the PKCE verifier, honours each code
once, and returns an ID token whose claims a test can change."""
from __future__ import annotations

import base64
import hashlib
import json
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def jwt(claims: dict) -> str:
    """An unsigned-looking JWT; the server never checks the signature of a
    token it got straight from the token endpoint."""
    return ".".join([_b64(json.dumps({"alg": "RS256", "typ": "JWT"}).encode()), _b64(json.dumps(claims).encode()),
                     _b64(b"signature")])


class FakeIssuer:
    def __init__(self, client_id="acadus-test", client_secret="s3cret-client"):
        self.client_id = client_id
        self.client_secret = client_secret
        self.email = "alice@example.org"
        self.claims: dict = {}            # overrides merged into the ID token
        self.drop_claims: set[str] = set()
        self.codes: dict[str, dict] = {}  # code -> authorize request
        self.used: set[str] = set()
        self.token_requests: list[dict] = []
        self.issuer_override: str | None = None
        self._server: ThreadingHTTPServer | None = None

    @property
    def issuer(self) -> str:
        return f"http://127.0.0.1:{self._server.server_address[1]}"

    def start(self) -> "FakeIssuer":
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def _json(self, status, data):
                payload = json.dumps(data).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def do_GET(self):
                url = urlsplit(self.path)
                if url.path == "/.well-known/openid-configuration":
                    return self._json(200, {"issuer": fake.issuer_override or fake.issuer,
                                            "authorization_endpoint": fake.issuer + "/authorize",
                                            "token_endpoint": fake.issuer + "/token",
                                            "token_endpoint_auth_methods_supported": ["client_secret_basic"]})
                if url.path == "/authorize":
                    q = {k: v[0] for k, v in parse_qs(url.query).items()}
                    code = secrets.token_urlsafe(16)
                    fake.codes[code] = q
                    self.send_response(302)
                    self.send_header("Location", q["redirect_uri"] + "?" + urlencode({"code": code, "state": q["state"]}))
                    self.end_headers()
                    return
                self._json(404, {"error": "not_found"})

            def do_POST(self):
                length = int(self.headers.get("Content-Length") or 0)
                form = {k: v[0] for k, v in parse_qs(self.rfile.read(length).decode()).items()}
                fake.token_requests.append({"form": form, "auth": self.headers.get("Authorization")})
                basic = base64.b64encode(f"{fake.client_id}:{fake.client_secret}".encode()).decode()
                if self.headers.get("Authorization") != f"Basic {basic}":
                    return self._json(401, {"error": "invalid_client"})
                code = form.get("code")
                req = fake.codes.get(code)
                if req is None or code in fake.used:
                    return self._json(400, {"error": "invalid_grant"})
                fake.used.add(code)
                if form.get("redirect_uri") != req["redirect_uri"]:
                    return self._json(400, {"error": "invalid_grant"})
                challenge = _b64(hashlib.sha256(form.get("code_verifier", "").encode()).digest())
                if challenge != req.get("code_challenge") or req.get("code_challenge_method") != "S256":
                    return self._json(400, {"error": "invalid_grant"})
                now = int(time.time())
                claims = {"iss": fake.issuer, "aud": fake.client_id, "sub": "1234", "email": fake.email,
                          "email_verified": True, "hd": fake.email.split("@")[1], "name": "Alice Example",
                          "iat": now, "exp": now + 600, "nonce": req.get("nonce")}
                claims.update(fake.claims)
                for k in fake.drop_claims:
                    claims.pop(k, None)
                return self._json(200, {"access_token": "at", "token_type": "Bearer", "id_token": jwt(claims)})

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self._server.serve_forever, daemon=True).start()
        return self

    def stop(self) -> None:
        if self._server:
            self._server.shutdown()
            self._server.server_close()
