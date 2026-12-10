"""
SSRF protection for the research fetcher.

* Only http/https, standard web ports, no embedded credentials.
* Hostnames are resolved and EVERY address must be public (no loopback, private,
  link-local, CGNAT, multicast, reserved, or cloud-metadata ranges). Mixed answers are
  rejected outright (DNS-rebinding defence).
* The connection is then pinned to the vetted address: urllib3's create_connection is
  wrapped so that, while a guarded fetch is running on the current thread, sockets can
  only be opened to addresses that passed the check. TLS still verifies the real hostname.
* Every redirect hop is re-validated by the caller (see fetch.py).
"""
from __future__ import annotations

import ipaddress
import socket
import threading
from urllib.parse import urlsplit

ALLOWED_SCHEMES = {"http", "https"}
ALLOWED_PORTS   = {None, 80, 443, 8080, 8443}
BLOCKED_HOSTNAMES = {
    "localhost", "localhost.localdomain", "ip6-localhost", "ip6-loopback",
    "metadata", "metadata.google.internal", "metadata.goog", "instance-data",
    "instance-data.ec2.internal", "metadata.azure.com",
}
BLOCKED_SUFFIXES = (".localhost", ".local", ".internal", ".lan", ".home", ".corp", ".intranet", ".arpa")
METADATA_IPS = {"169.254.169.254", "169.254.170.2", "100.100.100.200", "fd00:ec2::254"}


class BlockedURL(ValueError):
    """The URL/destination is not allowed (SSRF guard)."""


def ip_is_public(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str.split("%")[0])
    except ValueError:
        return False
    if ip.version == 6 and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    if str(ip) in METADATA_IPS:
        return False
    if (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast
            or ip.is_reserved or ip.is_unspecified or getattr(ip, "is_site_local", False)):
        return False
    return ip.is_global


def validate_url(url: str) -> tuple[str, str, int]:
    """Static checks. Returns (scheme, host, port) or raises BlockedURL."""
    if not isinstance(url, str) or len(url) > 2048:
        raise BlockedURL("invalid URL")
    try:
        parts = urlsplit(url.strip())
        port = parts.port
    except ValueError:
        raise BlockedURL("malformed URL")
    scheme = (parts.scheme or "").lower()
    if scheme not in ALLOWED_SCHEMES:
        raise BlockedURL(f"scheme '{scheme or '?'}' is not allowed (http/https only)")
    if parts.username or parts.password:
        raise BlockedURL("URLs with embedded credentials are not allowed")
    host = (parts.hostname or "").rstrip(".").lower()
    if not host:
        raise BlockedURL("URL has no host")
    if port not in ALLOWED_PORTS:
        raise BlockedURL(f"port {port} is not allowed")
    if host in BLOCKED_HOSTNAMES or host.endswith(BLOCKED_SUFFIXES):
        raise BlockedURL(f"host '{host}' is a local/internal name")
    # literal IPs (any notation the resolver understands) are checked after resolution too
    try:
        literal = ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        literal = None
    if literal is not None and not ip_is_public(str(literal)):
        raise BlockedURL(f"address {host} is not a public internet address")
    return scheme, host, port or (443 if scheme == "https" else 80)


def resolve_public(host: str, port: int) -> list[str]:
    """Resolve and require that every address is public. Returns the vetted IPs."""
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror as e:
        raise BlockedURL(f"could not resolve {host} ({e.strerror or e})")
    ips = []
    for info in infos:
        ip = info[4][0]
        if not ip_is_public(ip):
            raise BlockedURL(f"{host} resolves to a non-public address ({ip})")
        if ip not in ips:
            ips.append(ip)
    if not ips:
        raise BlockedURL(f"{host} has no usable address")
    return ips


# ── connection pinning ───────────────────────────────────────────────────────
_tls = threading.local()
_installed = False


def _install():
    global _installed
    if _installed:
        return
    import urllib3.util.connection as uconn
    original = uconn.create_connection

    def guarded_create_connection(address, *args, **kwargs):
        guard = getattr(_tls, "guard", None)
        if guard is None:
            return original(address, *args, **kwargs)
        host, port = address[0], address[1]
        if (host, port) in guard.get("allow_raw", set()):          # e.g. an explicitly configured proxy
            return original(address, *args, **kwargs)
        ips = guard["resolver"](host, port)
        last_err = None
        for ip in ips:
            try:
                return original((ip, port), *args, **kwargs)
            except OSError as e:
                last_err = e
        raise last_err or OSError(f"could not connect to {host}")

    uconn.create_connection = guarded_create_connection
    _installed = True


class guarded:
    """Context manager: sockets opened on this thread must go to vetted public IPs."""

    def __init__(self, resolver=resolve_public, allow_raw: set | None = None):
        _install()
        self.cfg = {"resolver": resolver, "allow_raw": allow_raw or set()}

    def __enter__(self):
        self.prev = getattr(_tls, "guard", None)
        _tls.guard = self.cfg
        return self

    def __exit__(self, *exc):
        _tls.guard = self.prev
        return False
