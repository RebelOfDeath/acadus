"""Rate limits behind a proxy: the sign-in limit keys on the client address, and
`X-Forwarded-For` counts only when the immediate peer is a trusted proxy."""
import ipaddress

import pytest
from server_support import build_org, make_cfg
from starlette.requests import Request

from acadus_kb.server import config as C
from acadus_kb.server.app import client_address

NETS = [ipaddress.ip_network(c) for c in ("10.0.0.0/8", "192.168.1.5/32")]


def req(peer, *forwarded):
    headers = [(b"x-forwarded-for", v.encode()) for v in forwarded]
    return Request({"type": "http", "headers": headers, "client": (peer, 5000), "method": "GET", "path": "/"})


def test_no_trusted_proxies_means_the_peer_always():
    assert client_address(req("203.0.113.9", "1.2.3.4"), []) == "203.0.113.9"


def test_an_untrusted_peers_header_is_ignored():
    assert client_address(req("203.0.113.9", "1.2.3.4"), NETS) == "203.0.113.9"
    assert client_address(req("203.0.113.9", "10.1.1.1, 10.2.2.2"), NETS) == "203.0.113.9"


def test_a_trusted_peer_gives_the_right_most_untrusted_address():
    assert client_address(req("10.0.0.7", "198.51.100.4"), NETS) == "198.51.100.4"
    # The client's own spoofed entry sits to the left of what the proxy appended.
    assert client_address(req("10.0.0.7", "6.6.6.6, 198.51.100.4"), NETS) == "198.51.100.4"
    # Several trusted hops on the right are skipped.
    assert client_address(req("10.0.0.7", "198.51.100.4, 10.9.9.9, 192.168.1.5"), NETS) == "198.51.100.4"
    # Repeated headers are one list, in order.
    assert client_address(req("10.0.0.7", "6.6.6.6", "198.51.100.4"), NETS) == "198.51.100.4"
    assert client_address(req("2001:db8::1", "2001:db8::2"), [ipaddress.ip_network("2001:db8::1/128")]) == "2001:db8::2"


def test_a_missing_all_trusted_or_unparseable_header_falls_back_to_the_peer():
    assert client_address(req("10.0.0.7"), NETS) == "10.0.0.7"
    assert client_address(req("10.0.0.7", "10.1.1.1, 10.2.2.2"), NETS) == "10.0.0.7"
    assert client_address(req("10.0.0.7", "198.51.100.4, not-an-address"), NETS) == "10.0.0.7"


def test_trusted_proxies_are_validated():
    assert C.from_dict({"server": {"trusted_proxies": ["10.0.0.0/8", "::1"]}}).trusted_proxies == ["10.0.0.0/8", "::1"]
    with pytest.raises(C.KBError, match="trusted_proxies"):
        C.from_dict({"server": {"trusted_proxies": ["not-a-network"]}})


@pytest.fixture
def close():
    made = []
    yield made.append
    for o in made:
        o.worker.shutdown(timeout=10)
        o.db.dispose()


def limited(tmp_path, db_url, close, proxies):
    o = build_org(make_cfg(tmp_path, db_url, auth={"login_rate_per_minute": 2}, server={"trusted_proxies": proxies}))
    close(o)
    return o


def hit(o, peer, forwarded=None):
    c = o.client(client=(peer, 4000))
    return c.get("/auth/login", headers={"X-Forwarded-For": forwarded} if forwarded else {}).status_code


def test_clients_behind_a_trusted_proxy_are_limited_separately(tmp_path, db_url, server_env, close):
    o = limited(tmp_path, db_url, close, ["10.0.0.0/8"])
    assert [hit(o, "10.0.0.7", "198.51.100.1") for _ in range(3)] == [200, 200, 429]
    assert hit(o, "10.0.0.7", "198.51.100.2") == 200, "another client behind the same proxy has its own allowance"


def test_without_trusted_proxies_everyone_behind_one_proxy_shares_the_limit(tmp_path, db_url, server_env, close):
    o = limited(tmp_path, db_url, close, [])
    assert [hit(o, "10.0.0.7", "198.51.100.1") for _ in range(2)] == [200, 200]
    assert hit(o, "10.0.0.7", "198.51.100.2") == 429


def test_a_spoofed_header_from_an_untrusted_peer_does_not_reset_the_limit(tmp_path, db_url, server_env, close):
    o = limited(tmp_path, db_url, close, ["10.0.0.0/8"])
    codes = [hit(o, "203.0.113.9", f"198.51.100.{i}") for i in range(3)]
    assert codes == [200, 200, 429], "a new forged address each time does not buy a new allowance"
