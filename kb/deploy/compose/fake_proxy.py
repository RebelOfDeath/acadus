"""A stand-in for an authenticating proxy (oauth2-proxy, Istio claim-to-header),
for trying the server's `header` auth mode on one machine. It signs nobody in:
every request is forwarded as the person named by `FAKE_PROXY_EMAIL`, or by an
`X-Fake-User` request header when present. Do not run it anywhere else.

For each request it removes the identity header, the proxy secret header, and
the `X-Fake-User` header the client sent, then adds the identity header and the
secret header from its own environment, which is what a real proxy must do."""
import http.client
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

UPSTREAM = urlsplit(os.environ.get("FAKE_PROXY_UPSTREAM", "http://server-header:8480"))
IDENTITY_HEADER = os.environ.get("FAKE_PROXY_IDENTITY_HEADER", "X-Auth-Request-Email")
SECRET_HEADER = os.environ.get("FAKE_PROXY_SECRET_HEADER", "X-Acadus-Proxy-Secret")
SECRET = os.environ.get("ACADUS_PROXY_SECRET", "")
DEFAULT_USER = os.environ.get("FAKE_PROXY_EMAIL", "alice@example.org")
HOP = {"connection", "keep-alive", "transfer-encoding", "te", "trailer", "upgrade", "proxy-authorization", "proxy-authenticate"}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _forward(self):
        who = self.headers.get("X-Fake-User") or DEFAULT_USER
        drop = {IDENTITY_HEADER.lower(), SECRET_HEADER.lower(), "x-fake-user", "host", "content-length"} | HOP
        headers = {k: v for k, v in self.headers.items() if k.lower() not in drop}
        headers[IDENTITY_HEADER] = who
        headers[SECRET_HEADER] = SECRET
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else None
        conn = http.client.HTTPConnection(UPSTREAM.hostname, UPSTREAM.port or 80, timeout=300)
        try:
            conn.request(self.command, self.path, body=body, headers=headers)
            resp = conn.getresponse()
            data = resp.read()
        except OSError as e:
            self.send_error(502, f"upstream unavailable: {e}")
            return
        finally:
            conn.close()
        self.send_response(resp.status)
        for k, v in resp.getheaders():
            if k.lower() not in HOP and k.lower() != "content-length":
                self.send_header(k, v)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = do_OPTIONS = _forward

    def log_message(self, fmt, *args):
        print(f"proxy: {self.address_string()} {fmt % args}", file=sys.stderr, flush=True)


if __name__ == "__main__":
    port = int(os.environ.get("FAKE_PROXY_PORT", "8481"))
    print(f"fake proxy on :{port} forwarding to {UPSTREAM.geturl()} as {DEFAULT_USER}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
