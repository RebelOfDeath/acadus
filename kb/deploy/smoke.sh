#!/usr/bin/env bash
# Starts the org server from docker-compose.server.yml (token mode, Postgres),
# creates a user, a group, a KB, a grant, and a personal access token with the
# admin CLI through `docker compose exec`, then checks /healthz, a KB page, and
# the snapshot with curl. With the header profile (the default; --no-header
# skips it) it also checks the identity header behind the fake proxy and that a
# request around the proxy is refused. Everything is removed at the end.
#
#   deploy/smoke.sh [--no-header] [--keep]
#
# Needs docker with the compose plugin, curl, tar, and python3. Environment:
#   SMOKE_PROJECT      compose project name (default acadus-smoke)
#   ACADUS_SERVER_PORT host port of the server (default: a free port)
#   ACADUS_PROXY_PORT  host port of the fake proxy (default: a free port)
set -euo pipefail

cd "$(dirname "$0")/.."
HEADER=1
KEEP=0
for arg in "$@"; do
  case "$arg" in
    --no-header) HEADER=0 ;;
    --keep) KEEP=1 ;;
    -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

free_port() { python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }

export ACADUS_SERVER_PORT="${ACADUS_SERVER_PORT:-$(free_port)}"
export ACADUS_PROXY_PORT="${ACADUS_PROXY_PORT:-$(free_port)}"
export ACADUS_SERVER_TOKEN="smoke-token-$(python3 -c 'import secrets; print(secrets.token_hex(16))')"
export ACADUS_PROXY_SECRET="smoke-proxy-secret-$(python3 -c 'import secrets; print(secrets.token_hex(16))')"
PROJECT="${SMOKE_PROJECT:-acadus-smoke}"
dc() { docker compose -p "$PROJECT" -f docker-compose.server.yml "$@"; }
acadus() { dc exec -T server acadus-kb -q server "$@"; }
WORK="$(mktemp -d)"
STEPS=0

cleanup() {
  status=$?
  if [ "$KEEP" = 1 ] && [ "$status" = 0 ]; then
    echo "smoke: left running (project $PROJECT, server on http://127.0.0.1:$ACADUS_SERVER_PORT); stop it with: docker compose -p $PROJECT -f docker-compose.server.yml --profile header down -v"
  else
    if [ "$status" != 0 ]; then
      echo "smoke: FAILED; server log follows" >&2
      dc --profile header logs --no-color --tail 40 server server-header proxy >&2 || true
    fi
    dc --profile header down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  rm -rf "$WORK"
  exit "$status"
}
trap cleanup EXIT

ok() { STEPS=$((STEPS + 1)); echo "ok   $*"; }
fail() { echo "FAIL $*" >&2; exit 1; }
expect_code() {  # expect_code CODE DESCRIPTION curl-args...
  local want="$1" what="$2"; shift 2
  local got
  got="$(curl -s -o /dev/null -w '%{http_code}' "$@")"
  [ "$got" = "$want" ] || fail "$what: expected HTTP $want, got $got"
  ok "$what (HTTP $got)"
}
json_field() { python3 -c 'import json, sys; print(json.loads(sys.stdin.read().strip().splitlines()[-1])[sys.argv[1]])' "$1"; }

echo "smoke: project $PROJECT, server on 127.0.0.1:$ACADUS_SERVER_PORT"
dc up -d --build --wait --wait-timeout 300 >/dev/null 2>&1 || { dc ps >&2; fail "the stack did not become healthy"; }
BASE="http://127.0.0.1:$ACADUS_SERVER_PORT"
ok "server and Postgres are healthy"

[ "$(curl -s "$BASE/healthz")" = "ok" ] || fail "/healthz did not answer ok"
ok "GET /healthz answers ok (the database is reachable)"
expect_code 401 "an unauthenticated request to a KB is refused" "$BASE/kb/hall/api/info"

acadus user add alice@example.org --name Alice >/dev/null
acadus group add research >/dev/null
acadus group add-member research alice@example.org >/dev/null
acadus kb create hall --name "HALL" --owner alice@example.org >/dev/null
acadus grant add hall reader --group research >/dev/null
PAT="$(acadus token create alice@example.org --name smoke --kb hall --expires-days 1 | json_field token)"
case "$PAT" in acadus_pat_*) ok "created a user, a group, a KB, a grant, and a token with the admin CLI" ;; *) fail "no token was printed" ;; esac

AUTH=(-H "Authorization: Bearer $PAT")
[ "$(curl -s "${AUTH[@]}" "$BASE/api/me" | json_field email)" = "alice@example.org" ] || fail "/api/me did not name alice"
ok "the token signs in as alice@example.org"
[ "$(curl -s "${AUTH[@]}" "$BASE/kb/hall/api/info" | json_field role)" = "owner" ] || fail "alice is not owner of hall"
ok "GET /kb/hall/api/info: alice is owner of hall"
curl -s -o "$WORK/page.html" -w '%{http_code}' "${AUTH[@]}" "$BASE/kb/hall/" | grep -q '^200$' || fail "the KB page did not load"
grep -qi '<html\|<!doctype' "$WORK/page.html" || fail "the KB page is not HTML"
ok "GET /kb/hall/ serves the web UI"
expect_code 200 "GET /kb/hall/api/overview" "${AUTH[@]}" "$BASE/kb/hall/api/overview"

curl -s -D "$WORK/snap.headers" -o "$WORK/snap.tar.gz" "${AUTH[@]}" "$BASE/kb/hall/api/snapshot"
tar -tzf "$WORK/snap.tar.gz" | grep -q 'acadus-kb.toml' || fail "the snapshot has no acadus-kb.toml"
ETAG="$(tr -d '\r' < "$WORK/snap.headers" | sed -n 's/^[Ee][Tt]ag: *//p')"
[ -n "$ETAG" ] || fail "the snapshot has no ETag"
ok "GET /kb/hall/api/snapshot returns a tarball with the KB's files (ETag $ETAG)"
expect_code 304 "the snapshot answers 304 for an unchanged ETag" "${AUTH[@]}" -H "If-None-Match: $ETAG" "$BASE/kb/hall/api/snapshot"
expect_code 404 "a KB that does not exist answers 404" "${AUTH[@]}" "$BASE/kb/nope/api/info"

acadus backup --format json --out /tmp/smoke-backup.tar.gz >/dev/null
dc exec -T server tar -tzf /tmp/smoke-backup.tar.gz | grep -q manifest.json || fail "the backup has no manifest"
ok 'acadus-kb server backup wrote an archive with a manifest'

# The server restarts onto the same Postgres and volume with its data intact.
dc restart server >/dev/null 2>&1
for _ in $(seq 1 60); do [ "$(curl -s "$BASE/healthz" 2>/dev/null)" = "ok" ] && break; sleep 1; done
[ "$(curl -s "${AUTH[@]}" "$BASE/kb/hall/api/info" | json_field role)" = "owner" ] || fail "the KB was lost across a restart"
ok "the KB, the grant, and the token survive a server restart"

if [ "$HEADER" = 1 ]; then
  dc --profile header up -d --build --wait --wait-timeout 300 >/dev/null 2>&1 || { dc --profile header ps >&2; fail "the header profile did not become healthy"; }
  PROXY="http://127.0.0.1:$ACADUS_PROXY_PORT"
  ok "header profile: server-header and the fake proxy are healthy"
  [ "$(curl -s "$PROXY/api/me" | json_field email)" = "alice@example.org" ] || fail "the proxy did not sign alice in"
  ok "behind the fake proxy, /api/me is alice@example.org (identity header plus secret header)"
  [ "$(curl -s -H 'X-Fake-User: bob@example.org' "$PROXY/api/me" | json_field email)" = "bob@example.org" ] || fail "the proxy did not forward bob"
  ok "the proxy can act as another person (X-Fake-User), and the server creates the account"
  ROUND="$(dc exec -T server-header python -c "
import urllib.request, urllib.error
def code(headers):
    req = urllib.request.Request('http://127.0.0.1:8480/api/me', headers=headers)
    try:
        return urllib.request.urlopen(req).status
    except urllib.error.HTTPError as e:
        return e.code
print(code({'X-Auth-Request-Email': 'alice@example.org'}), code({'X-Auth-Request-Email': 'alice@example.org', 'X-Acadus-Proxy-Secret': 'wrong'}))
")"
  [ "$ROUND" = "401 401" ] || fail "a request around the proxy was not refused (got: $ROUND)"
  ok "a forged identity header without the proxy secret, and with a wrong one, is refused (HTTP 401)"
fi

echo "smoke: all $STEPS checks passed"
