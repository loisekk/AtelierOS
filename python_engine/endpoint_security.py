"""SSRF-safe endpoint validation and bounded redirect fetching for LLM provider APIs."""

from __future__ import annotations

import ipaddress
import socket
from typing import Any, Callable
from urllib.parse import urljoin, urlparse

import httpx

LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
BLOCKED_METADATA_HOSTS = frozenset(
    {
        "169.254.169.254",
        "metadata.google.internal",
        "metadata",
        "metadata.azure.internal",
        "100.100.100.200",
    }
)
MAX_ENDPOINT_REDIRECTS = 3

ResolverFn = Callable[[str, int], list[str]]


class EndpointSecurityError(ValueError):
    """Raised when an endpoint URL violates SSRF or transport security rules."""


def _default_resolve_ips(hostname: str, port: int) -> list[str]:
    try:
        infos = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise EndpointSecurityError(
            f"DNS resolution failed for provider host '{hostname}': {exc}"
        ) from exc
    ips: list[str] = []
    for info in infos:
        addr = info[4][0]
        if "%" in addr:
            addr = addr.split("%", 1)[0]
        if addr not in ips:
            ips.append(addr)
    if not ips:
        raise EndpointSecurityError(f"No IP addresses resolved for host '{hostname}'")
    return ips


def _validate_resolved_ip(
    ip_str: str,
    *,
    is_explicit_loopback_host: bool,
    allow_private_lan: bool,
) -> None:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError as exc:
        raise EndpointSecurityError(f"Invalid IP address '{ip_str}' for provider endpoint") from exc

    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped

    # Always block link-local (169.254.0.0/16, fe80::/10), unspecified (0.0.0.0), and multicast.
    if ip.is_link_local or ip.is_unspecified or ip.is_multicast:
        raise EndpointSecurityError(
            f"Blocked unsafe non-routable / metadata IP address '{ip}' in provider endpoint"
        )

    if ip.is_loopback:
        if not is_explicit_loopback_host:
            raise EndpointSecurityError(
                "DNS resolved non-loopback hostname to loopback IP (blocked DNS rebinding defense)"
            )
        return

    if ip.is_private or ip.is_reserved:
        if not allow_private_lan:
            raise EndpointSecurityError(
                f"Private/LAN endpoint IP '{ip}' requires explicit user LAN confirmation"
            )


def validate_endpoint_url(
    raw_url: str,
    *,
    is_local_provider: bool = False,
    allow_private_lan: bool = False,
    resolve_ips: ResolverFn | None = None,
) -> str:
    """Validate URL scheme, host, credentials absence, and resolved IP ranges against SSRF."""
    if not isinstance(raw_url, str) or not raw_url.strip():
        raise EndpointSecurityError("Provider endpoint URL cannot be empty")
    cleaned = raw_url.strip().rstrip("/")
    parsed = urlparse(cleaned)

    scheme = (parsed.scheme or "").lower()
    if scheme not in ("https", "http"):
        raise EndpointSecurityError(
            f"Unsupported URL scheme '{parsed.scheme}'; only HTTPS (or HTTP for local loopback) is permitted"
        )
    if parsed.username or parsed.password:
        raise EndpointSecurityError("Embedded URL username/password credentials are forbidden")
    if parsed.query or parsed.fragment:
        raise EndpointSecurityError("Query strings and URL fragments are forbidden in provider base endpoints")

    hostname = (parsed.hostname or "").strip().lower()
    if not hostname:
        raise EndpointSecurityError("Provider endpoint URL is missing a valid hostname")
    if hostname in BLOCKED_METADATA_HOSTS:
        raise EndpointSecurityError(f"Blocked cloud metadata destination '{hostname}'")

    is_loopback = hostname in LOOPBACK_HOSTS
    if not is_loopback:
        try:
            literal_ip = ipaddress.ip_address(hostname)
            is_loopback = literal_ip.is_loopback
        except ValueError:
            pass

    is_private_lan_literal = False
    if not is_loopback:
        try:
            literal_ip = ipaddress.ip_address(hostname)
            is_private_lan_literal = literal_ip.is_private and not literal_ip.is_link_local
        except ValueError:
            is_private_lan_literal = hostname.endswith(".local")

    if scheme == "http":
        if is_loopback:
            pass
        elif allow_private_lan and (is_private_lan_literal or is_local_provider):
            pass
        else:
            raise EndpointSecurityError(
                "HTTP is permitted only for local loopback (127.0.0.1, localhost, ::1) or explicitly confirmed LAN endpoints; use HTTPS"
            )

    port = parsed.port or (443 if scheme == "https" else 80)

    # Validate literal IPs immediately; for hostnames run DNS checks unless explicit local hostname.
    try:
        ipaddress.ip_address(hostname)
        ips = [hostname]
    except ValueError:
        if hostname == "localhost":
            ips = ["127.0.0.1"]
        else:
            resolver = resolve_ips or _default_resolve_ips
            ips = resolver(hostname, port)

    for ip_str in ips:
        _validate_resolved_ip(
            ip_str,
            is_explicit_loopback_host=is_loopback,
            allow_private_lan=allow_private_lan,
        )

    return cleaned


async def ssrf_safe_request(
    client: httpx.AsyncClient,
    method: str,
    url: str,
    *,
    headers: dict[str, str] | None = None,
    json_body: dict[str, Any] | None = None,
    timeout: float = 15.0,
    is_local_provider: bool = False,
    allow_private_lan: bool = False,
    resolve_ips: ResolverFn | None = None,
) -> httpx.Response:
    """Execute an HTTP request while disabling automatic redirects and validating every redirect hop."""
    current_url = url
    base_parts = urlparse(current_url)
    base_url = f"{base_parts.scheme}://{base_parts.netloc}"
    validate_endpoint_url(
        base_url,
        is_local_provider=is_local_provider,
        allow_private_lan=allow_private_lan,
        resolve_ips=resolve_ips,
    )

    for _hop in range(MAX_ENDPOINT_REDIRECTS + 1):
        resp = await client.request(
            method,
            current_url,
            headers=headers,
            json=json_body,
            timeout=timeout,
            follow_redirects=False,
        )
        if resp.status_code not in (301, 302, 303, 307, 308):
            return resp

        location = resp.headers.get("location")
        if not location:
            raise EndpointSecurityError("Upstream provider returned redirect without Location header")
        next_url = urljoin(current_url, location)
        next_parts = urlparse(next_url)
        next_base = f"{next_parts.scheme}://{next_parts.netloc}"
        validate_endpoint_url(
            next_base,
            is_local_provider=is_local_provider,
            allow_private_lan=allow_private_lan,
            resolve_ips=resolve_ips,
        )
        # Drop Authorization headers across cross-origin redirects to avoid credential leak.
        if headers and next_parts.netloc != base_parts.netloc:
            headers = {
                k: v
                for k, v in headers.items()
                if k.lower() not in ("authorization", "x-api-key", "x-goog-api-key")
            }
        current_url = next_url

    raise EndpointSecurityError(f"Exceeded max redirects ({MAX_ENDPOINT_REDIRECTS}) validating provider endpoint")
