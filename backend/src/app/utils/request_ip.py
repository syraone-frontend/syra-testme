from __future__ import annotations

import ipaddress
import logging
from collections.abc import Mapping
from functools import lru_cache

from ..core.config import get_settings

logger = logging.getLogger(__name__)

_PRIVATE_PROXY_CIDRS = (
    "127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16",
    "::1/128", "fc00::/7", "fe80::/10",
)
# https://www.cloudflare.com/ips-v4 and /ips-v6 (fetched 2026-10-22); extend via TRUSTED_PROXY_CIDRS if CF adds ranges.
CLOUDFLARE_CIDRS = (
    "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18",
    "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17",
    "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
    "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32",
    "2a06:98c0::/29", "2c0f:f248::/32",
)
# AuditLog.ip_address is String(45); a longer value would fail the audit insert.
_MAX_CLIENT_ID_LEN = 45


@lru_cache(maxsize=16)
def _networks(cidrs: tuple[str, ...]) -> tuple:
    nets = []
    for cidr in cidrs:
        try:
            nets.append(ipaddress.ip_network(cidr, strict=False))
        except ValueError:
            logger.warning("Ignoring invalid trusted proxy CIDR %r", cidr)
    return tuple(nets)


def trusted_proxy_networks() -> tuple:
    """Our own proxies: loopback/private/link-local ranges plus the extra TRUSTED_PROXY_CIDRS.

    The Cloudflare ranges are not included; get_client_ip skips at most one Cloudflare hop.
    Invalid extra entries are logged once and skipped; this never raises.
    """
    extra = tuple(v.strip() for v in str(get_settings().TRUSTED_PROXY_CIDRS or "").split(",") if v.strip())
    return _networks(_PRIVATE_PROXY_CIDRS + extra)


def _parse_ip(raw):
    value = str(raw or "").strip().strip('"')
    if value.startswith("["):                    # [v6] or [v6]:port
        end = value.find("]")
        value = value[1:end] if end > 0 else value[1:]
    elif value.count(":") == 1:                  # v4:port
        value = value.split(":", 1)[0]
    value = value.split("%", 1)[0]               # drop an IPv6 zone id (fe80::1%eth0)
    try:
        addr = ipaddress.ip_address(value)
    except ValueError:
        return None
    return getattr(addr, "ipv4_mapped", None) or addr


def _in_any(addr, nets) -> bool:
    return any(addr in net for net in nets)       # cross-version membership is False, never raises


def _forwarded_for_hops(headers) -> list[str]:
    getlist = getattr(headers, "getlist", None)   # starlette Headers: several XFF lines possible
    values = getlist("x-forwarded-for") if callable(getlist) else [headers.get("x-forwarded-for")]
    hops: list[str] = []
    for value in values:
        hops.extend(part.strip() for part in str(value or "").split(",") if part.strip())
    return hops


def _peer_ip(client) -> str | None:
    # The socket peer, used when X-Forwarded-For is present but cannot be resolved. Under gunicorn
    # --forwarded-allow-ips '*' uvicorn has already replaced it with XFF[0], so accept only an address.
    addr = _parse_ip(getattr(client, "host", None))
    return str(addr) if addr is not None else None


def get_client_ip(*, headers: Mapping[str, object] | None = None, client=None) -> str | None:
    """Client address = the right-most X-Forwarded-For hop that is not one of our proxies.

    Each proxy appends the address it received the request from, so entries to the left of the
    first untrusted hop are client-controlled and are ignored (no spoofing of the rate-limit key or
    of audit IPs). From the right, our own proxies (private ranges, TRUSTED_PROXY_CIDRS) are skipped
    without limit, then at most one Cloudflare hop: the edge our nginx saw. The hop left of that edge
    is the client even when it is a Cloudflare address (a Worker egress IP), because a Worker sets
    the X-Forwarded-For entries to its left. A hop that is not an address falls back to the socket
    peer; this never raises.
    """
    if headers:
        hops = _forwarded_for_hops(headers)
        if hops:
            own_proxies = trusted_proxy_networks()
            cloudflare = _networks(CLOUDFLARE_CIDRS)
            via_cloudflare = False
            for hop in reversed(hops):
                addr = _parse_ip(hop)
                if addr is None:
                    return _peer_ip(client)              # malformed hop: no client address to trust
                if via_cloudflare:
                    return str(addr)                     # left of the edge: the client, whatever it is
                if _in_any(addr, own_proxies):
                    continue
                if not _in_any(addr, cloudflare):
                    return str(addr)
                via_cloudflare = True
            # Every hop is one of our proxies. If one of them is a Cloudflare edge (appended by our own
            # nginx), CF-Connecting-IP was set by Cloudflare and is the client; this covers an nginx that
            # overwrites X-Forwarded-For with $remote_addr (otherwise all users behind one edge share a key).
            if via_cloudflare:
                cf_ip = _parse_ip(headers.get("cf-connecting-ip"))
                if cf_ip is not None:
                    return str(cf_ip)
            return str(_parse_ip(hops[0]))               # every hop parsed above
    host = getattr(client, "host", None)
    return host[:_MAX_CLIENT_ID_LEN] if isinstance(host, str) else host


def get_request_ip(request) -> str | None:
    if request is None:
        return None
    return get_client_ip(headers=getattr(request, "headers", None), client=getattr(request, "client", None))


def get_websocket_ip(websocket) -> str | None:
    if websocket is None:
        return None
    return get_client_ip(headers=getattr(websocket, "headers", None), client=getattr(websocket, "client", None))
