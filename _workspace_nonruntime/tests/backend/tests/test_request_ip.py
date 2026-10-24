import ipaddress
import logging
from types import SimpleNamespace

import pytest
from starlette.datastructures import Headers

from src.app.core.config import get_settings
from src.app.utils import request_ip

UNKNOWN_LOGIN = {"email": "nobody@example.com", "password": "Password123!"}


def _fake_request(*, peer=None, headers=None, raw=None):
    if raw is not None:
        built = Headers(raw=[(name.encode("latin-1"), value.encode("latin-1")) for name, value in raw])
    else:
        built = Headers(headers=headers or {})
    return SimpleNamespace(headers=built, client=SimpleNamespace(host=peer) if peer is not None else None)


@pytest.mark.parametrize(
    ("xff", "extra", "peer", "expected"),
    [
        pytest.param(None, {}, "10.0.0.5", "10.0.0.5", id="no-proxy"),
        pytest.param(None, {}, "testclient", "testclient", id="testclient"),
        pytest.param("203.0.113.7", {}, "127.0.0.1", "203.0.113.7", id="single-hop"),
        pytest.param("203.0.113.7, 172.70.1.1", {}, "127.0.0.1", "203.0.113.7", id="cloudflare-chain"),
        pytest.param(
            "198.51.100.66, 203.0.113.7, 172.70.1.1", {}, "127.0.0.1", "203.0.113.7", id="spoofed-plus-cloudflare"
        ),
        pytest.param(
            "203.0.113.7, 172.70.1.1, 172.18.0.1", {}, "127.0.0.1", "203.0.113.7", id="cloudflare-plus-container-nginx"
        ),
        pytest.param("10.1.2.3, 203.0.113.9, 162.158.4.4", {}, "127.0.0.1", "203.0.113.9", id="corporate-proxy"),
        pytest.param(
            "162.158.4.4", {"cf-connecting-ip": "203.0.113.7"}, "127.0.0.1", "203.0.113.7", id="nginx-overwrote-xff"
        ),
        pytest.param("162.158.4.4", {}, "127.0.0.1", "162.158.4.4", id="overwrote-no-cf-header"),
        pytest.param(
            "162.158.0.5, 198.51.100.200",
            {"cf-connecting-ip": "203.0.113.99"},
            "127.0.0.1",
            "198.51.100.200",
            id="direct-to-origin-forger",
        ),
        pytest.param("10.0.0.2, 127.0.0.1", {}, "127.0.0.1", "10.0.0.2", id="all-private"),
        pytest.param("203.0.113.7:4711, 162.158.1.1", {}, "127.0.0.1", "203.0.113.7", id="v4-with-port"),
        pytest.param("[2001:db8::1]:443, 2606:4700::1", {}, "127.0.0.1", "2001:db8::1", id="v6-bracket-port"),
        pytest.param("::ffff:203.0.113.7", {}, "127.0.0.1", "203.0.113.7", id="ipv4-mapped"),
        # An unparsable hop next to our proxies falls back to the socket peer (Review Focus 4).
        pytest.param("not-an-ip", {}, "127.0.0.1", "127.0.0.1", id="garbage"),
        # At most one Cloudflare hop (the edge our nginx saw) is skipped; a Worker egress IP left of it is the client.
        pytest.param(
            "198.51.100.1, 2a06:98c0:3600::103, 172.70.1.1",
            {},
            "127.0.0.1",
            "2a06:98c0:3600::103",
            id="cloudflare-worker-behind-edge",
        ),
        pytest.param(
            "198.51.100.1, 2a06:98c0:3600::103, 172.70.1.1, 172.18.0.1",
            {},
            "127.0.0.1",
            "2a06:98c0:3600::103",
            id="cloudflare-worker-behind-edge-and-container-nginx",
        ),
    ],
)
def test_request_ip_resolves_client_through_trusted_proxies(xff, extra, peer, expected):
    headers = dict(extra)
    if xff is not None:
        headers["x-forwarded-for"] = xff
    assert request_ip.get_request_ip(_fake_request(peer=peer, headers=headers)) == expected


def test_request_ip_joins_several_forwarded_for_lines():
    request = _fake_request(
        peer="127.0.0.1",
        raw=[("x-forwarded-for", "198.51.100.1"), ("x-forwarded-for", "203.0.113.7, 172.70.1.1")],
    )
    assert request_ip.get_request_ip(request) == "203.0.113.7"


def test_request_ip_trusts_extra_proxy_cidrs(monkeypatch):
    request = _fake_request(peer="127.0.0.1", headers={"x-forwarded-for": "203.0.113.7, 198.51.100.10"})
    assert request_ip.get_request_ip(request) == "198.51.100.10"

    monkeypatch.setattr(get_settings(), "TRUSTED_PROXY_CIDRS", "198.51.100.0/24")
    assert request_ip.get_request_ip(request) == "203.0.113.7"

    # Operator-added proxies are skipped without limit, unlike the one-hop cap on Cloudflare ranges.
    chained = _fake_request(
        peer="127.0.0.1", headers={"x-forwarded-for": "203.0.113.7, 172.70.1.1, 198.51.100.10, 198.51.100.11"}
    )
    assert request_ip.get_request_ip(chained) == "203.0.113.7"


def test_request_ip_skips_invalid_trusted_proxy_cidr(monkeypatch, caplog):
    monkeypatch.setattr(get_settings(), "TRUSTED_PROXY_CIDRS", "not-a-cidr, 198.51.100.0/24")
    request = _fake_request(peer="127.0.0.1", headers={"x-forwarded-for": "203.0.113.7, 198.51.100.10"})

    with caplog.at_level(logging.WARNING, logger=request_ip.__name__):
        assert request_ip.get_request_ip(request) == "203.0.113.7"

    assert "not-a-cidr" in caplog.text


def test_request_ip_never_returns_more_than_an_audit_column_holds():
    # Under gunicorn --forwarded-allow-ips '*' the peer is uvicorn's copy of XFF[0], so it can be anything.
    long_peer = _fake_request(peer="a" * 2000, headers={"x-forwarded-for": "a" * 2000})
    assert request_ip.get_request_ip(long_peer) is None

    scoped = _fake_request(peer="127.0.0.1", headers={"x-forwarded-for": "fe80::1%" + "x" * 100 + ", 203.0.113.7"})
    assert request_ip.get_request_ip(scoped) == "203.0.113.7"

    scoped_only = _fake_request(peer="127.0.0.1", headers={"x-forwarded-for": "2001:db8::1%" + "x" * 100})
    assert request_ip.get_request_ip(scoped_only) == "2001:db8::1"


@pytest.mark.parametrize("xff", ["garbage", "", "unknown", "2001:db8::1", "1.2.3.4, , not-an-ip, 10.0.0.1", "a" * 2000])
def test_request_ip_handles_malformed_forwarded_for(xff):
    request = _fake_request(peer="127.0.0.1", headers={"x-forwarded-for": xff})
    ip = request_ip.get_request_ip(request)
    assert ip is None or ipaddress.ip_address(ip)  # never raises, always a valid IP or None


def test_websocket_ip_uses_the_same_resolution():
    websocket = _fake_request(peer="127.0.0.1", headers={"x-forwarded-for": "198.51.100.66, 203.0.113.7, 172.70.1.1"})
    assert request_ip.get_websocket_ip(websocket) == "203.0.113.7"


def test_rotating_spoofed_forwarded_for_does_not_bypass_login_limit(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_LOGIN", "1/minute")

    first = client.post(
        "/api/auth/login", json=UNKNOWN_LOGIN, headers={"X-Forwarded-For": "1.1.1.1, 203.0.113.30, 172.70.1.1"}
    )
    rotated = client.post(
        "/api/auth/login", json=UNKNOWN_LOGIN, headers={"X-Forwarded-For": "2.2.2.2, 203.0.113.30, 172.70.1.1"}
    )

    assert first.status_code == 401, first.text
    assert rotated.status_code == 429, rotated.text


def test_category_audit_ip_ignores_spoofed_forwarded_for(client, admin_headers, session_factory):
    from sqlalchemy import select

    from src.app.models import AuditLog

    response = client.post(
        "/api/categories/",
        json={"name": "Spoof Check"},
        headers={**admin_headers, "X-Forwarded-For": "198.51.100.66, 203.0.113.30, 172.70.1.1"},
    )
    assert response.status_code == 200, response.text

    session = session_factory()
    try:
        row = session.scalars(select(AuditLog).where(AuditLog.action == "CATEGORY_CREATED")).one()
    finally:
        session.close()
    assert row.ip_address == "203.0.113.30"
