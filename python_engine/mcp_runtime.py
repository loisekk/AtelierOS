"""Phase 6 & 8 MCP Runtime Client (Official Python SDK v2 / Streamable HTTP + Rust-Supervised STDIO)."""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import time
import uuid
from contextlib import AsyncExitStack, asynccontextmanager
from dataclasses import dataclass, field
import inspect
from datetime import datetime, timedelta, timezone


def _mcp_read_timeout_arg(client_session_cls: Any, timeout_s: float) -> Any:
    """Adapt read_timeout_seconds across mcp 1.x (timedelta) and mcp 2.x (float)."""
    param = inspect.signature(client_session_cls.__init__).parameters.get("read_timeout_seconds")
    raw = str(param.annotation) if param is not None else ""
    if "timedelta" in raw and "float" not in raw:
        return timedelta(seconds=float(timeout_s))
    return float(timeout_s)
from pathlib import Path
from typing import Any, AsyncIterator

import anyio
import httpx

from capability_registry import (
    CapabilityManifest,
    InvocationContext,
    sanitize_untrusted_description,
    validate_tool_schema,
)
from endpoint_security import EndpointSecurityError, validate_endpoint_url
from memory_security import redact_detected_secrets
from supervisor_client import SupervisorClientProtocol

_VALID_TOOL_NAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
MAX_MCP_CONFIG_BYTES = 256 * 1024
MAX_MCP_SERVERS = 50
MAX_SSE_EVENT_BYTES = 1024 * 1024
MAX_MCP_RESPONSE_BYTES = 128 * 1024
SUPPORTED_MCP_CONFIG_VERSION = 1
_PLAINTEXT_SECRET_KEYS = frozenset(
    {
        "env",
        "headers",
        "authorization",
        "apikey",
        "api_key",
        "token",
        "secret",
        "password",
        "accesstoken",
        "access_token",
    }
)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def make_mcp_server_id(workspace_root: str, server_key: str) -> str:
    norm_ws = os.path.normpath(workspace_root).rstrip("/\\").lower()
    raw = f"{norm_ws}|{server_key.strip()}"
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:12]
    safe_key = re.sub(r"[^A-Za-z0-9_-]+", "_", server_key.strip()).strip("_")[:24] or "srv"
    return f"mcp_{safe_key}_{digest}"


def normalize_mcp_capability_id(server_id: str, tool_name: str) -> str:
    if not _VALID_TOOL_NAME_RE.match(tool_name):
        raise ValueError(f"Unsafe or invalid MCP tool name '{tool_name}'")
    return f"{server_id}::{tool_name}"


@dataclass
class ManagedMcpServer:
    server_id: str
    workspace_root: str
    display_name: str
    transport: str  # streamable_http | stdio_supervised | stdio_unsupported
    endpoint_or_target: str
    secret_ref: str | None = None
    protocol_version: str | None = None
    enabled: bool = False
    trust_state: str = "untrusted"  # untrusted | pending_trust | trusted | revoked | blocked
    connection_state: str = "discovered"
    tool_list_hash: str | None = None
    tools_manifest: list[CapabilityManifest] = field(default_factory=list)
    last_error: str | None = None
    last_discovered_at: str | None = None
    allow_private_lan: bool = False
    remote_data_consent: bool = False
    config_version: int = SUPPORTED_MCP_CONFIG_VERSION
    scope: str = "project"  # personal | project
    args: list[str] = field(default_factory=list)
    env_refs: dict[str, str] = field(default_factory=dict)
    settings: dict[str, Any] = field(default_factory=dict)
    allowed_tools: list[str] = field(default_factory=list)
    permission_meta: dict[str, Any] = field(default_factory=dict)
    last_health_at: str | None = None
    active_pid: int | None = None
    created_at: str = field(default_factory=_utc_now_iso)
    updated_at: str = field(default_factory=_utc_now_iso)

    def to_db_record(self) -> dict[str, Any]:
        return {
            "id": self.server_id,
            "workspaceRoot": self.workspace_root,
            "displayName": self.display_name,
            "transport": self.transport,
            "endpointOrTarget": self.endpoint_or_target,
            "secretRef": self.secret_ref,
            "protocolVersion": self.protocol_version,
            "enabled": bool(self.enabled),
            "trustState": self.trust_state,
            "connectionState": self.connection_state,
            "toolListHash": self.tool_list_hash,
            "toolsManifestJson": json.dumps(
                [
                    {
                        "capabilityId": m.capability_id,
                        "name": m.name,
                        "description": m.description,
                        "inputSchema": m.input_schema,
                        "outputSchema": m.output_schema,
                        "untrustedHints": m.untrusted_hints,
                    }
                    for m in self.tools_manifest
                ]
            ),
            "lastError": self.last_error,
            "lastDiscoveredAt": self.last_discovered_at,
            "configVersion": self.config_version,
            "scope": self.scope,
            "argsJson": json.dumps(self.args),
            "envRefsJson": json.dumps(self.env_refs),
            "settingsJson": json.dumps(self.settings),
            "allowedToolsJson": json.dumps(self.allowed_tools),
            "permissionMetaJson": json.dumps(self.permission_meta),
            "lastHealthAt": self.last_health_at,
            "activePid": self.active_pid,
            "createdAt": self.created_at,
            "updatedAt": self.updated_at,
        }

    @classmethod
    def from_db_record(cls, raw: dict[str, Any]) -> ManagedMcpServer:
        settings = json.loads(raw.get("settingsJson") or "{}")
        tools_raw = json.loads(raw.get("toolsManifestJson") or "[]")
        srv_id = str(raw["id"])
        display = str(raw.get("displayName") or srv_id)
        perm_meta = json.loads(raw.get("permissionMetaJson") or "{}")
        manifests: list[CapabilityManifest] = []
        for item in tools_raw:
            if not isinstance(item, dict) or not item.get("capabilityId"):
                continue
            t_name = str(item.get("name") or "")
            tool_meta = perm_meta.get(t_name) if isinstance(perm_meta, dict) else {}
            if not isinstance(tool_meta, dict):
                tool_meta = {}
            manifests.append(
                CapabilityManifest(
                    capability_id=str(item["capabilityId"]),
                    provider_id="mcp_runtime",
                    kind="mcp",
                    name=t_name,
                    display_name=f"{display} / {t_name}",
                    description=str(item.get("description") or f"MCP tool {t_name}"),
                    version=str(raw.get("protocolVersion") or "2026-07-28"),
                    input_schema=dict(item.get("inputSchema") or {"type": "object", "properties": {}}),
                    output_schema=item.get("outputSchema"),
                    source_ref=srv_id,
                    trust_state=str(raw.get("trustState") or "pending_trust"),
                    availability="ready" if raw.get("enabled") and raw.get("trustState") == "trusted" else "unavailable",
                    required_scopes=("mcp_tools",) if raw.get("transport") == "stdio_supervised" else ("mcp_tools", "network_egress"),
                    risk_class=tool_meta.get("riskClass") or "external_write",
                    approval_policy=tool_meta.get("approvalPolicy") or "grant_or_approve",
                    enabled=bool(raw.get("enabled", False)),
                    untrusted_hints=dict(item.get("untrustedHints") or {}),
                )
            )
        return cls(
            server_id=srv_id,
            workspace_root=str(raw.get("workspaceRoot") or "."),
            display_name=display,
            transport=str(raw.get("transport") or "streamable_http"),
            endpoint_or_target=str(raw.get("endpointOrTarget") or ""),
            secret_ref=raw.get("secretRef"),
            protocol_version=raw.get("protocolVersion"),
            enabled=bool(raw.get("enabled", False)),
            trust_state=str(raw.get("trustState") or "untrusted"),
            connection_state=str(raw.get("connectionState") or "disconnected"),
            tool_list_hash=raw.get("toolListHash"),
            tools_manifest=manifests,
            last_error=raw.get("lastError"),
            last_discovered_at=raw.get("lastDiscoveredAt"),
            allow_private_lan=bool(settings.get("allowPrivateLan", False)),
            remote_data_consent=bool(raw.get("enabled", False) and raw.get("trustState") == "trusted"),
            config_version=int(raw.get("configVersion") or 1),
            scope=str(raw.get("scope") or "project"),
            args=[str(a) for a in json.loads(raw.get("argsJson") or "[]")],
            env_refs={str(k): str(v) for k, v in json.loads(raw.get("envRefsJson") or "{}").items()},
            settings=settings if isinstance(settings, dict) else {},
            allowed_tools=[str(a) for a in json.loads(raw.get("allowedToolsJson") or "[]")],
            permission_meta=perm_meta if isinstance(perm_meta, dict) else {},
            last_health_at=raw.get("lastHealthAt"),
            active_pid=raw.get("activePid"),
            created_at=str(raw.get("createdAt") or _utc_now_iso()),
            updated_at=str(raw.get("updatedAt") or _utc_now_iso()),
        )

    def to_public_dict(self) -> dict[str, Any]:
        return {
            **self.to_db_record(),
            "args": list(self.args),
            "envRefs": dict(self.env_refs),
            "settings": dict(self.settings),
            "allowedTools": list(self.allowed_tools),
            "permissionMeta": dict(self.permission_meta),
            "toolCount": len(self.tools_manifest),
            "tools": [m.to_db_record() for m in self.tools_manifest],
        }


class McpRuntimeManager:
    """Lazy, SSRF-guarded MCP v2 runtime supporting Streamable HTTP and Rust-supervised STDIO."""

    provider_id: str = "mcp_runtime"

    def __init__(
        self,
        *,
        supervisor: SupervisorClientProtocol | None = None,
        resolve_ips: Any | None = None,
        request_timeout_s: float = 20.0,
    ) -> None:
        self._supervisor = supervisor
        self._resolve_ips = resolve_ips
        self._request_timeout_s = max(1.0, float(request_timeout_s))
        self._servers: dict[str, ManagedMcpServer] = {}
        self._active_calls: dict[str, asyncio.Task[Any]] = {}
        self._active_stdio_sessions: dict[str, set[str]] = {}
        self._client_factory: Any | None = None

    def _has_stdio_supervisor_bridge(self) -> bool:
        return (
            self._supervisor is not None
            and callable(getattr(self._supervisor, "spawn_process", None))
            and callable(getattr(self._supervisor, "poll_events", None))
            and callable(getattr(self._supervisor, "write_stdin", None))
            and callable(getattr(self._supervisor, "terminate", None))
        )

    async def load_persisted_servers(self) -> list[ManagedMcpServer]:
        if self._supervisor is None:
            return list(self._servers.values())
        rows = await self._supervisor.db_list_mcp_servers()
        for row in rows:
            srv = ManagedMcpServer.from_db_record(row)
            self._servers[srv.server_id] = srv
        return list(self._servers.values())

    def register_server(self, server: ManagedMcpServer) -> ManagedMcpServer:
        self._servers[server.server_id] = server
        return server

    def get_server(self, server_id: str) -> ManagedMcpServer | None:
        return self._servers.get(server_id)

    def list_servers(self) -> list[ManagedMcpServer]:
        return list(self._servers.values())

    async def persist_server_state(self, server: ManagedMcpServer, *, emit_event: bool = False) -> None:
        server.updated_at = _utc_now_iso()
        if self._supervisor is None:
            return
        await self._supervisor.db_upsert_mcp_server(server.to_db_record())
        if emit_event:
            try:
                await self._supervisor.db_append_event(
                    {
                        "eventId": f"evt_mcp_{hashlib.sha256(f'{server.server_id}:{server.connection_state}:{server.updated_at}'.encode()).hexdigest()[:16]}",
                        "schemaVersion": 1,
                        "correlationId": server.server_id,
                        "agentId": "system",
                        "runId": None,
                        "sessionId": None,
                        "taskId": None,
                        "eventType": "mcp.server.state_changed",
                        "source": "mcp_runtime",
                        "occurredAt": server.updated_at,
                        "payloadJson": json.dumps(
                            {
                                "serverId": server.server_id,
                                "displayName": server.display_name,
                                "transport": server.transport,
                                "trustState": server.trust_state,
                                "connectionState": server.connection_state,
                                "lastError": server.last_error,
                            }
                        ),
                        "redacted": False,
                    }
                )
            except Exception:
                pass

    async def discover_workspace_config(
        self,
        workspace_root: str,
        *,
        persist: bool = True,
    ) -> list[ManagedMcpServer]:
        """Reads .mcp.json safely without connecting, stripping all raw env/secrets."""
        mcp_path = Path(workspace_root) / ".mcp.json"
        if not mcp_path.is_file():
            return []
        raw_bytes = mcp_path.read_bytes()
        if len(raw_bytes) > MAX_MCP_CONFIG_BYTES:
            raise ValueError(f".mcp.json exceeds max supported size ({MAX_MCP_CONFIG_BYTES} bytes)")
        parsed = json.loads(raw_bytes.decode("utf-8"))
        servers_obj = parsed.get("mcpServers") or {}
        if not isinstance(servers_obj, dict):
            raise ValueError(".mcp.json 'mcpServers' must be an object")

        existing_by_id: dict[str, dict[str, Any]] = {}
        if self._supervisor is not None:
            try:
                for row in await self._supervisor.db_list_mcp_servers():
                    existing_by_id[str(row["id"])] = row
            except Exception:
                pass

        discovered: list[ManagedMcpServer] = []
        for idx, (srv_key, cfg) in enumerate(sorted(servers_obj.items())):
            if idx >= MAX_MCP_SERVERS or not isinstance(cfg, dict):
                continue
            sid = make_mcp_server_id(workspace_root, str(srv_key))
            prev = existing_by_id.get(sid) or {}
            raw_type = str(cfg.get("type") or cfg.get("transport") or "").strip().lower()
            raw_url = cfg.get("url")
            raw_cmd = cfg.get("command")

            if raw_url or raw_type in ("http", "streamable_http", "streamable-http"):
                url_str = str(raw_url or "").strip()
                try:
                    allow_lan = bool(cfg.get("allowPrivateLan", False))
                    clean_url = validate_endpoint_url(
                        url_str,
                        is_local_provider=True,
                        allow_private_lan=allow_lan,
                        resolve_ips=self._resolve_ips,
                    )
                    transport = "streamable_http"
                    conn_state = str(prev.get("connectionState") or "pending_authorization")
                    last_err = None
                    if conn_state == "connected":
                        # Lazy connection model: startup discovery never auto-reconnects
                        conn_state = "disconnected"
                except EndpointSecurityError as exc:
                    clean_url = url_str
                    transport = "streamable_http"
                    conn_state = "unavailable"
                    last_err = str(exc)

                srv = ManagedMcpServer(
                    server_id=sid,
                    workspace_root=workspace_root,
                    display_name=str(srv_key),
                    transport=transport,
                    endpoint_or_target=clean_url,
                    secret_ref=prev.get("secretRef"),
                    protocol_version=prev.get("protocolVersion"),
                    enabled=bool(prev.get("enabled", False)),
                    trust_state=str(prev.get("trustState") or "pending_trust"),
                    connection_state=conn_state,
                    tool_list_hash=prev.get("toolListHash"),
                    last_error=last_err,
                    allow_private_lan=bool(cfg.get("allowPrivateLan", False)),
                    remote_data_consent=bool(prev.get("enabled", False) and prev.get("trustState") == "trusted"),
                )
            elif raw_type == "sse":
                srv = ManagedMcpServer(
                    server_id=sid,
                    workspace_root=workspace_root,
                    display_name=str(srv_key),
                    transport="streamable_http",
                    endpoint_or_target=str(raw_url or ""),
                    enabled=False,
                    trust_state="untrusted",
                    connection_state="unsupported_transport",
                    last_error="Legacy HTTP+SSE MCP transport is deprecated; use Streamable HTTP",
                )
            else:
                cmd_label = str(raw_cmd or "").strip() or "stdio"
                raw_args = cfg.get("args")
                if raw_args is not None and not isinstance(raw_args, list):
                    raise ValueError(f"MCP server '{srv_key}' args must be a JSON array, never a shell string")
                args_list = [str(a) for a in (raw_args or [])]
                raw_env_refs = cfg.get("envRefs") or {}
                if not isinstance(raw_env_refs, dict):
                    raw_env_refs = {}
                clean_env_refs = {
                    str(k): str(v)
                    for k, v in raw_env_refs.items()
                    if isinstance(v, str) and v.startswith("atelier:")
                }
                if self._has_stdio_supervisor_bridge() and cmd_label != "stdio":
                    srv = ManagedMcpServer(
                        server_id=sid,
                        workspace_root=workspace_root,
                        display_name=str(srv_key),
                        transport="stdio_supervised",
                        endpoint_or_target=cmd_label,
                        secret_ref=prev.get("secretRef"),
                        protocol_version=prev.get("protocolVersion"),
                        enabled=bool(prev.get("enabled", False)),
                        trust_state=str(prev.get("trustState") or "pending_trust"),
                        connection_state=str(prev.get("connectionState") or "pending_authorization"),
                        tool_list_hash=prev.get("toolListHash"),
                        scope=str(parsed.get("scope") or prev.get("scope") or "project"),
                        args=args_list,
                        env_refs=clean_env_refs,
                        settings=dict(cfg.get("settings") or {}),
                        allowed_tools=[str(t) for t in (cfg.get("allowedTools") or [])],
                        permission_meta=dict(cfg.get("permissionMeta") or {}),
                        remote_data_consent=bool(prev.get("enabled", False) and prev.get("trustState") == "trusted"),
                    )
                else:
                    srv = ManagedMcpServer(
                        server_id=sid,
                        workspace_root=workspace_root,
                        display_name=str(srv_key),
                        transport="stdio_unsupported",
                        endpoint_or_target=cmd_label,
                        enabled=False,
                        trust_state="untrusted",
                        connection_state="unsupported_transport",
                        last_error="Local STDIO MCP requires a dedicated Rust-supervised structured bridge (unsupported without supervisor)",
                    )

            self.register_server(srv)
            discovered.append(srv)
            if persist:
                await self.persist_server_state(srv)
        return discovered

    async def discover_personal_config(
        self,
        *,
        config_path: Path | None = None,
        persist: bool = True,
    ) -> list[ManagedMcpServer]:
        path = config_path or (Path.home() / ".atelier-os" / "mcp.json")
        if not path.is_file():
            return []
        raw_obj = json.loads(path.read_text(encoding="utf-8"))
        return await self.import_config(
            raw_obj,
            workspace_root=str(path.parent),
            default_scope="personal",
            persist=persist,
        )

    @staticmethod
    def _validate_no_plaintext_secrets_in_cfg(srv_key: str, cfg: dict[str, Any]) -> None:
        for key, val in cfg.items():
            lower = str(key).lower()
            if lower in _PLAINTEXT_SECRET_KEYS:
                if isinstance(val, dict):
                    for ek, ev in val.items():
                        if isinstance(ev, str) and ev.strip() and not ev.strip().startswith("atelier:"):
                            raise ValueError(
                                f"Plaintext secret detected in MCP server '{srv_key}' field '{key}.{ek}'; store secrets in Rust Vault and use envRefs"
                            )
                elif isinstance(val, str) and val.strip() and not val.strip().startswith("atelier:"):
                    raise ValueError(
                        f"Plaintext secret detected in MCP server '{srv_key}' field '{key}'; store secrets in Rust Vault"
                    )

    async def import_config(
        self,
        config_obj: dict[str, Any],
        *,
        workspace_root: str = ".",
        default_scope: str = "project",
        persist: bool = True,
    ) -> list[ManagedMcpServer]:
        if not isinstance(config_obj, dict):
            raise ValueError("MCP configuration root must be a JSON object")
        version = int(config_obj.get("configVersion") or SUPPORTED_MCP_CONFIG_VERSION)
        if version != SUPPORTED_MCP_CONFIG_VERSION:
            raise ValueError(
                f"Unsupported MCP configVersion={version}; expected {SUPPORTED_MCP_CONFIG_VERSION}"
            )
        scope = str(config_obj.get("scope") or default_scope).strip().lower()
        if scope not in ("personal", "project"):
            raise ValueError(f"Invalid MCP scope '{scope}'; expected 'personal' or 'project'")

        servers_obj = config_obj.get("mcpServers") or {}
        if not isinstance(servers_obj, dict):
            raise ValueError("MCP configuration 'mcpServers' must be a JSON object")

        imported: list[ManagedMcpServer] = []
        for idx, (srv_key, cfg) in enumerate(sorted(servers_obj.items())):
            if idx >= MAX_MCP_SERVERS:
                break
            if not isinstance(cfg, dict):
                raise ValueError(f"MCP server entry '{srv_key}' must be an object")
            self._validate_no_plaintext_secrets_in_cfg(str(srv_key), cfg)
            raw_type = str(cfg.get("transport") or cfg.get("type") or "").strip().lower()
            endpoint = str(cfg.get("endpointOrTarget") or cfg.get("url") or cfg.get("command") or "").strip()
            raw_args = cfg.get("args", [])
            if not isinstance(raw_args, list) or any(not isinstance(a, str) for a in raw_args):
                raise ValueError(f"MCP server '{srv_key}' args must be an array of strings")
            if raw_type in ("http", "streamable_http", "streamable-http") or (not raw_type and endpoint.startswith(("http://", "https://"))):
                transport = "streamable_http"
            elif raw_type in ("stdio", "stdio_supervised"):
                if not self._has_stdio_supervisor_bridge():
                    raise RuntimeError("Cannot import stdio server without Rust supervisor bridge")
                transport = "stdio_supervised"
            elif raw_type == "sse":
                raise ValueError(f"Legacy SSE transport rejected for '{srv_key}'; use streamable_http")
            else:
                transport = "stdio_supervised" if self._has_stdio_supervisor_bridge() else "stdio_unsupported"

            sid = str(cfg.get("id") or make_mcp_server_id(f"{scope}:{workspace_root}", str(srv_key))).strip()
            env_refs_raw = cfg.get("envRefs") or {}
            if not isinstance(env_refs_raw, dict) or any(
                not isinstance(v, str) or not v.startswith("atelier:") for v in env_refs_raw.values()
            ):
                raise ValueError(f"MCP server '{srv_key}' envRefs values must be opaque 'atelier:...' references")

            srv = await self.upsert_manual_server(
                server_id=sid,
                workspace_root=workspace_root,
                display_name=str(cfg.get("displayName") or srv_key),
                transport=transport,
                endpoint_or_target=endpoint,
                args=list(raw_args),
                env_refs={str(k): str(v) for k, v in env_refs_raw.items()},
                settings=dict(cfg.get("settings") or {}),
                scope=scope,
                allowed_tools=[str(t) for t in (cfg.get("allowedTools") or [])],
                permission_meta=dict(cfg.get("permissionMeta") or {}),
                secret_ref=cfg.get("secretRef"),
                enabled=bool(cfg.get("enabled", False)),
                trusted=bool(cfg.get("trusted", False)),
                persist=persist,
            )
            imported.append(srv)
        return imported

    def export_config(self, *, scope: str = "all") -> dict[str, Any]:
        norm_scope = scope.strip().lower() or "all"
        if norm_scope not in ("all", "personal", "project"):
            raise ValueError(f"Invalid export scope '{scope}'")
        servers_out: dict[str, Any] = {}
        for srv in sorted(self._servers.values(), key=lambda s: (s.display_name.lower(), s.server_id)):
            if norm_scope != "all" and srv.scope != norm_scope:
                continue
            entry: dict[str, Any] = {
                "id": srv.server_id,
                "displayName": srv.display_name,
                "transport": srv.transport,
                "scope": srv.scope,
                "enabled": bool(srv.enabled),
                "settings": dict(srv.settings),
                "allowedTools": list(srv.allowed_tools),
                "permissionMeta": dict(srv.permission_meta),
            }
            if srv.transport == "streamable_http":
                entry["url"] = srv.endpoint_or_target
            else:
                entry["command"] = srv.endpoint_or_target
                entry["args"] = list(srv.args)
            if srv.env_refs:
                entry["envRefs"] = dict(srv.env_refs)
            if srv.secret_ref:
                entry["secretRef"] = srv.secret_ref
            servers_out[srv.server_id] = entry
        return {
            "configVersion": SUPPORTED_MCP_CONFIG_VERSION,
            "scope": norm_scope,
            "exportedAt": _utc_now_iso(),
            "mcpServers": servers_out,
        }

    async def upsert_manual_server(
        self,
        *,
        server_id: str | None = None,
        workspace_root: str = ".",
        display_name: str,
        transport: str,
        endpoint_or_target: str,
        args: list[str] | None = None,
        env_refs: dict[str, str] | None = None,
        env_secrets: dict[str, str] | None = None,
        secret_value: str | None = None,
        secret_ref: str | None = None,
        settings: dict[str, Any] | None = None,
        scope: str = "project",
        allowed_tools: list[str] | None = None,
        permission_meta: dict[str, Any] | None = None,
        enabled: bool = False,
        trusted: bool = False,
        persist: bool = True,
    ) -> ManagedMcpServer:
        clean_name = display_name.strip()
        if not clean_name:
            raise ValueError("MCP server displayName must not be empty")
        clean_scope = scope.strip().lower()
        if clean_scope not in ("personal", "project"):
            raise ValueError("MCP scope must be 'personal' or 'project'")
        sid = (server_id or make_mcp_server_id(f"{clean_scope}:{workspace_root}", clean_name)).strip()
        clean_transport = transport.strip().lower()
        if clean_transport == "stdio":
            clean_transport = "stdio_supervised"
        if clean_transport not in ("streamable_http", "stdio_supervised"):
            raise ValueError(f"Unsupported MCP transport '{transport}'")
        if clean_transport == "stdio_supervised" and not self._has_stdio_supervisor_bridge():
            raise RuntimeError("Local stdio MCP requires Rust supervisor bridge")

        clean_args = [str(a) for a in (args or [])]
        cfg_settings = dict(settings or {})
        allow_lan = bool(cfg_settings.get("allowPrivateLan", False))
        clean_target = endpoint_or_target.strip()
        if clean_transport == "streamable_http":
            clean_target = validate_endpoint_url(
                clean_target,
                is_local_provider=True,
                allow_private_lan=allow_lan,
                resolve_ips=self._resolve_ips,
            )
        elif not clean_target:
            raise ValueError("Local stdio MCP server requires a verified executable command")

        resolved_env_refs = dict(env_refs or {})
        if env_secrets and self._supervisor is not None:
            for k, v in env_secrets.items():
                key_clean = str(k).strip()
                val_clean = str(v).strip()
                if key_clean and val_clean:
                    st = await self._supervisor.set_mcp_env_secret(sid, key_clean, val_clean)
                    if st.get("secretRef"):
                        resolved_env_refs[key_clean] = str(st["secretRef"])
                    else:
                        resolved_env_refs[key_clean] = f"atelier:mcp_env:{sid.lower()}__{key_clean.lower()}"

        resolved_secret_ref = secret_ref
        if secret_value is not None and secret_value.strip() and self._supervisor is not None:
            st = await self._supervisor.set_mcp_secret(sid, secret_value.strip())
            resolved_secret_ref = str(st.get("secretRef") or f"atelier:mcp:{sid}")

        existing = self._servers.get(sid)
        srv = ManagedMcpServer(
            server_id=sid,
            workspace_root=workspace_root,
            display_name=clean_name,
            transport=clean_transport,
            endpoint_or_target=clean_target,
            secret_ref=resolved_secret_ref if resolved_secret_ref is not None else (existing.secret_ref if existing else None),
            protocol_version=existing.protocol_version if existing else None,
            enabled=bool(enabled),
            trust_state="trusted" if trusted else (existing.trust_state if existing else "pending_trust"),
            connection_state="disconnected" if (trusted and enabled) else "pending_authorization",
            tool_list_hash=existing.tool_list_hash if existing else None,
            tools_manifest=list(existing.tools_manifest) if existing else [],
            allow_private_lan=allow_lan,
            remote_data_consent=bool(trusted and enabled),
            config_version=SUPPORTED_MCP_CONFIG_VERSION,
            scope=clean_scope,
            args=clean_args,
            env_refs=resolved_env_refs,
            settings=cfg_settings,
            allowed_tools=[str(t) for t in (allowed_tools or [])],
            permission_meta=dict(permission_meta or {}),
            created_at=existing.created_at if existing else _utc_now_iso(),
        )
        self.register_server(srv)
        if persist:
            await self.persist_server_state(srv, emit_event=True)
        return srv

    async def authorize_server(
        self,
        server_id: str,
        *,
        allow_remote_consent: bool = True,
        secret_ref: str | None = None,
    ) -> ManagedMcpServer:
        srv = self._servers.get(server_id)
        if srv is None:
            raise KeyError(f"MCP server '{server_id}' not found")
        if srv.transport not in ("streamable_http", "stdio_supervised") or (
            srv.transport == "stdio_supervised" and not self._has_stdio_supervisor_bridge()
        ):
            srv.connection_state = "unsupported_transport"
            srv.enabled = False
            await self.persist_server_state(srv, emit_event=True)
            raise RuntimeError(srv.last_error or "Unsupported MCP transport")
        if not allow_remote_consent:
            srv.connection_state = "pending_authorization"
            srv.enabled = False
            await self.persist_server_state(srv, emit_event=True)
            raise PermissionError("Explicit user consent required before connecting MCP server")
        if secret_ref is not None:
            if not secret_ref.startswith("atelier:mcp:"):
                raise ValueError("MCP secret_ref must use opaque 'atelier:mcp:<id>' format")
            srv.secret_ref = secret_ref
        srv.trust_state = "trusted"
        srv.enabled = True
        srv.remote_data_consent = True
        srv.connection_state = "disconnected"
        srv.last_error = None
        await self.persist_server_state(srv, emit_event=True)
        return srv

    async def set_server_enabled(self, server_id: str, enabled: bool) -> ManagedMcpServer:
        srv = self._servers.get(server_id)
        if srv is None:
            raise KeyError(f"MCP server '{server_id}' not found")
        if enabled:
            return await self.authorize_server(server_id, allow_remote_consent=True)
        await self.disconnect_server(server_id)
        srv.enabled = False
        srv.connection_state = "disabled"
        await self.persist_server_state(srv, emit_event=True)
        return srv

    async def disconnect_server(self, server_id: str) -> ManagedMcpServer:
        srv = self._servers.get(server_id)
        if srv is None:
            raise KeyError(f"MCP server '{server_id}' not found")
        for inv_id, task in list(self._active_calls.items()):
            if not task.done():
                task.cancel()
        sids = list(self._active_stdio_sessions.pop(server_id, set()))
        if self._supervisor is not None:
            for sid in sids:
                try:
                    await self._supervisor.terminate(sid, grace_ms=300)
                except Exception:
                    pass
        srv.active_pid = None
        srv.connection_state = "disconnected" if srv.enabled else "disabled"
        await self.persist_server_state(srv, emit_event=True)
        return srv

    async def delete_server(self, server_id: str) -> bool:
        if server_id in self._servers:
            try:
                await self.disconnect_server(server_id)
            except Exception:
                pass
            self._servers.pop(server_id, None)
        if self._supervisor is not None:
            return await self._supervisor.db_delete_mcp_server(server_id)
        return True

    async def revoke_server(self, server_id: str, *, reason: str = "Revoked by operator") -> ManagedMcpServer:
        srv = self._servers.get(server_id)
        if srv is None:
            raise KeyError(f"MCP server '{server_id}' not found")
        srv.enabled = False
        srv.trust_state = "revoked"
        srv.connection_state = "revoked"
        srv.remote_data_consent = False
        srv.tools_manifest = []
        srv.last_error = reason
        await self.persist_server_state(srv, emit_event=True)
        return srv

    def _validate_server_ready_for_io(self, srv: ManagedMcpServer) -> str:
        if srv.trust_state in ("revoked", "blocked", "untrusted", "pending_trust"):
            raise PermissionError(
                f"MCP server '{srv.server_id}' is not trusted (state='{srv.trust_state}')"
            )
        if not srv.enabled:
            raise PermissionError(f"MCP server '{srv.server_id}' is disabled")
        if srv.transport == "stdio_supervised":
            if not self._has_stdio_supervisor_bridge():
                srv.connection_state = "unsupported_transport"
                raise RuntimeError("Local STDIO MCP requires Rust supervisor bridge")
            if not srv.remote_data_consent:
                raise PermissionError(f"MCP server '{srv.server_id}' lacks explicit connection consent")
            if not srv.endpoint_or_target.strip():
                raise ValueError(f"MCP server '{srv.server_id}' is missing executable command")
            return srv.endpoint_or_target.strip()
        if srv.transport != "streamable_http":
            srv.connection_state = "unsupported_transport"
            raise RuntimeError(
                "Local STDIO MCP servers cannot bypass Rust supervision; only Streamable HTTP or stdio_supervised is active"
            )
        if not srv.remote_data_consent:
            raise PermissionError(f"MCP server '{srv.server_id}' lacks explicit connection consent")
        return validate_endpoint_url(
            srv.endpoint_or_target,
            is_local_provider=True,
            allow_private_lan=srv.allow_private_lan,
            resolve_ips=self._resolve_ips,
        )

    def _effective_timeout_s(self, srv: ManagedMcpServer) -> float:
        custom = srv.settings.get("timeoutS") if isinstance(srv.settings, dict) else None
        if isinstance(custom, (int, float)) and custom >= 1:
            return float(custom)
        return self._request_timeout_s

    async def _build_http_headers(self, srv: ManagedMcpServer) -> dict[str, str]:
        headers: dict[str, str] = {}
        if srv.secret_ref and self._supervisor is not None:
            token = await self._supervisor.get_mcp_secret(srv.server_id)
            if token:
                headers["Authorization"] = f"Bearer {token}"
        return headers

    async def connect_and_discover_tools(self, server_id: str) -> list[CapabilityManifest]:
        """Connects lazily to an authorized Streamable HTTP or supervised STDIO MCP server."""
        srv = self._servers.get(server_id)
        if srv is None:
            raise KeyError(f"MCP server '{server_id}' not found")

        clean_target = self._validate_server_ready_for_io(srv)
        timeout_s = self._effective_timeout_s(srv)
        srv.connection_state = "connecting"
        await self.persist_server_state(srv, emit_event=True)

        headers = await self._build_http_headers(srv) if srv.transport == "streamable_http" else {}
        try:
            async with AsyncExitStack() as stack:
                read_stream, write_stream = await self._open_streams(stack, srv, clean_target, headers)
                from mcp.client.session import ClientSession

                session = await stack.enter_async_context(
                    ClientSession(
                        read_stream,
                        write_stream,
                        read_timeout_seconds=_mcp_read_timeout_arg(ClientSession, timeout_s),
                    )
                )
                init_res = await asyncio.wait_for(session.initialize(), timeout=timeout_s)
                srv.protocol_version = str(getattr(init_res, "protocolVersion", "") or "2026-07-28")
                list_res = await asyncio.wait_for(session.list_tools(), timeout=timeout_s)

            allowed_set = set(srv.allowed_tools) if srv.allowed_tools else None
            manifests: list[CapabilityManifest] = []
            for tool in getattr(list_res, "tools", []) or []:
                t_name = str(getattr(tool, "name", "") or "").strip()
                if allowed_set is not None and t_name not in allowed_set:
                    continue
                cap_id = normalize_mcp_capability_id(srv.server_id, t_name)
                schema = getattr(tool, "inputSchema", None) or {"type": "object", "properties": {}}
                validate_tool_schema(schema, label=cap_id)
                out_schema = getattr(tool, "outputSchema", None)
                if out_schema is not None:
                    validate_tool_schema(out_schema, label=f"{cap_id}.output")

                raw_desc = str(getattr(tool, "description", "") or f"MCP tool {t_name}")
                ann = getattr(tool, "annotations", None)
                hints = ann.model_dump() if hasattr(ann, "model_dump") else (dict(ann) if isinstance(ann, dict) else {})

                tool_meta = srv.permission_meta.get(t_name) if isinstance(srv.permission_meta, dict) else {}
                if not isinstance(tool_meta, dict):
                    tool_meta = {}
                risk_cls = str(tool_meta.get("riskClass") or "external_write")
                if risk_cls not in ("read_only_local", "read_only_external", "workspace_write", "process_exec", "external_write", "destructive", "sensitive_access"):
                    risk_cls = "external_write"
                app_pol = str(tool_meta.get("approvalPolicy") or "grant_or_approve")
                if app_pol not in ("auto_allow", "grant_or_approve", "always_approve", "deny"):
                    app_pol = "grant_or_approve"

                # Untrusted server metadata/annotations NEVER relax authorization:
                manifests.append(
                    CapabilityManifest(
                        capability_id=cap_id,
                        provider_id=self.provider_id,
                        kind="mcp",
                        name=t_name,
                        display_name=f"{srv.display_name} / {t_name}",
                        description=sanitize_untrusted_description(raw_desc),
                        version=srv.protocol_version or "2026-07-28",
                        input_schema=schema,
                        output_schema=out_schema,
                        source_ref=srv.server_id,
                        trust_state=srv.trust_state,
                        availability="ready",
                        required_scopes=("mcp_tools",) if srv.transport == "stdio_supervised" else ("mcp_tools", "network_egress"),
                        risk_class=risk_cls,  # type: ignore[arg-type]
                        approval_policy=app_pol,  # type: ignore[arg-type]
                        timeout_ms=int(timeout_s * 1000),
                        enabled=True,
                        untrusted_hints=hints,
                    )
                )

            hash_input = json.dumps(
                [
                    {
                        "capabilityId": m.capability_id,
                        "schema": m.input_schema,
                        "version": m.version,
                    }
                    for m in manifests
                ],
                sort_keys=True,
            )
            srv.tool_list_hash = hashlib.sha256(hash_input.encode("utf-8")).hexdigest()
            srv.tools_manifest = manifests
            srv.connection_state = "connected"
            srv.last_error = None
            srv.last_discovered_at = _utc_now_iso()
            srv.last_health_at = srv.last_discovered_at
            srv.active_pid = None
            await self.persist_server_state(srv, emit_event=True)
            return manifests
        except Exception as exc:
            srv.connection_state = "failed"
            srv.last_error = str(exc)[:300]
            srv.last_health_at = _utc_now_iso()
            srv.active_pid = None
            await self.persist_server_state(srv, emit_event=True)
            raise

    async def health_check_server(self, server_id: str) -> dict[str, Any]:
        started = time.monotonic()
        manifests = await self.connect_and_discover_tools(server_id)
        latency_ms = int((time.monotonic() - started) * 1000)
        srv = self._servers[server_id]
        return {
            "ok": True,
            "serverId": srv.server_id,
            "transport": srv.transport,
            "connectionState": srv.connection_state,
            "protocolVersion": srv.protocol_version,
            "toolCount": len(manifests),
            "lastHealthAt": srv.last_health_at,
            "latencyMs": latency_ms,
        }

    @asynccontextmanager
    async def _open_stdio_bridge(self, srv: ManagedMcpServer) -> AsyncIterator[tuple[Any, Any]]:
        assert self._supervisor is not None
        from mcp.shared.message import SessionMessage
        try:
            from mcp.types import jsonrpc_message_adapter

            def _validate_jsonrpc(raw_json: str) -> Any:
                return jsonrpc_message_adapter.validate_json(raw_json, by_name=False)
        except ImportError:
            from mcp.types import JSONRPCMessage

            def _validate_jsonrpc(raw_json: str) -> Any:
                return JSONRPCMessage.model_validate_json(raw_json, by_name=False)

        session_id = f"mcp-{re.sub(r'[^A-Za-z0-9_-]+', '_', srv.server_id)[:20]}-{uuid.uuid4().hex[:8]}"
        non_secret_env = srv.settings.get("nonSecretEnv") if isinstance(srv.settings, dict) else None
        spawn_info = await self._supervisor.spawn_process(
            {
                "sessionId": session_id,
                "adapterId": "mcp_stdio",
                "args": list(srv.args),
                "workspaceRoot": srv.workspace_root,
                "transportMode": "stdio_structured",
                "isolationClass": "host_supervised",
                "mcpServerId": srv.server_id,
                "mcpEnvRefs": dict(srv.env_refs),
                "extraEnv": non_secret_env if isinstance(non_secret_env, dict) else None,
            }
        )
        srv.active_pid = int(spawn_info.get("pid") or 0) or None
        self._active_stdio_sessions.setdefault(srv.server_id, set()).add(session_id)

        read_writer, read_stream = anyio.create_memory_object_stream(64)
        write_stream, write_reader = anyio.create_memory_object_stream(64)
        stderr_tail: list[str] = []

        stopping = False

        async def _stdout_pump() -> None:
            cursor = 0
            buf = ""
            try:
                while not stopping:
                    page = await self._supervisor.poll_events(session_id, after_seq=cursor, wait_ms=150)  # type: ignore[union-attr]
                    if stopping:
                        break
                    chunks = page.get("chunks") or []
                    for chunk in chunks:
                        cursor = max(cursor, int(chunk.get("seq") or cursor))
                        stream_name = str(chunk.get("stream") or "")
                        data = str(chunk.get("data") or "")
                        if stream_name == "stderr":
                            for ln in data.splitlines():
                                if ln.strip():
                                    stderr_tail.append(ln.strip()[:240])
                                    if len(stderr_tail) > 10:
                                        stderr_tail.pop(0)
                            continue
                        if stream_name == "stdout" and data:
                            buf += data
                            while "\n" in buf:
                                line, buf = buf.split("\n", 1)
                                stripped = line.strip()
                                if not stripped or not stripped.startswith("{"):
                                    continue
                                try:
                                    msg = _validate_jsonrpc(stripped)
                                    await read_writer.send(SessionMessage(message=msg))
                                except Exception:
                                    continue
                    proc_state = str(page.get("state") or "")
                    if proc_state in ("exited", "terminated", "failed") and not chunks:
                        if buf.strip().startswith("{"):
                            try:
                                msg = _validate_jsonrpc(buf.strip())
                                await read_writer.send(SessionMessage(message=msg))
                            except Exception:
                                pass
                        break
            finally:
                try:
                    await read_writer.aclose()
                except Exception:
                    pass

        async def _stdin_pump() -> None:
            try:
                async with write_reader:
                    async for sess_msg in write_reader:
                        payload = sess_msg.message.model_dump_json(by_alias=True, exclude_unset=True) + "\n"
                        await self._supervisor.write_stdin(session_id, payload)  # type: ignore[union-attr]
            except Exception as exc:
                stderr_tail.append(f"stdin pump error: {exc!r}"[:240])
                try:
                    await read_writer.aclose()
                except Exception:
                    pass

        pump_in = asyncio.create_task(_stdin_pump(), name=f"mcp-in-{session_id}")
        pump_out = asyncio.create_task(_stdout_pump(), name=f"mcp-out-{session_id}")
        try:
            yield read_stream, write_stream
        except Exception as exc:
            if stderr_tail:
                raise RuntimeError(f"{type(exc).__name__}: {exc} (child stderr: {'; '.join(stderr_tail)})") from exc
            raise
        finally:
            stopping = True
            for s in (read_writer, write_reader, read_stream, write_stream):
                try:
                    await s.aclose()
                except Exception:
                    pass
            try:
                await self._supervisor.terminate(session_id, grace_ms=150)
            except Exception:
                pass
            for t in (pump_in, pump_out):
                if not t.done():
                    t.cancel()
            try:
                await asyncio.wait_for(
                    asyncio.gather(pump_in, pump_out, return_exceptions=True),
                    timeout=1.5,
                )
            except asyncio.TimeoutError:
                pass
            if srv.server_id in self._active_stdio_sessions:
                self._active_stdio_sessions[srv.server_id].discard(session_id)
            srv.active_pid = None

    async def _open_streams(
        self,
        stack: AsyncExitStack,
        srv: ManagedMcpServer,
        target: str,
        headers: dict[str, str],
    ) -> tuple[Any, Any]:
        if srv.transport == "stdio_supervised":
            return await stack.enter_async_context(self._open_stdio_bridge(srv))
        if self._client_factory is not None:
            return await self._client_factory(stack, target, headers)
        from mcp.client.streamable_http import streamable_http_client

        http_client = await stack.enter_async_context(
            httpx.AsyncClient(
                headers=headers,
                timeout=self._effective_timeout_s(srv),
                follow_redirects=False,
            )
        )
        try:
            opened = await stack.enter_async_context(
                streamable_http_client(
                    target,
                    http_client=http_client,
                    max_sse_event_size=MAX_SSE_EVENT_BYTES,
                )
            )
        except TypeError:
            opened = await stack.enter_async_context(
                streamable_http_client(
                    target,
                    http_client=http_client,
                )
            )
        return opened[0], opened[1]

    async def discover_capabilities(self) -> list[CapabilityManifest]:
        # Lazy connection rule: only exposes already-discovered manifests of enabled trusted servers.
        out: list[CapabilityManifest] = []
        for srv in self._servers.values():
            if not srv.enabled or srv.trust_state != "trusted" or srv.connection_state in ("revoked", "unsupported_transport", "unavailable"):
                continue
            allowed_set = set(srv.allowed_tools) if srv.allowed_tools else None
            for manifest in srv.tools_manifest:
                if allowed_set is not None and manifest.name not in allowed_set:
                    continue
                out.append(manifest)
        return out

    async def probe_availability(self) -> dict[str, Any]:
        return {
            "providerId": self.provider_id,
            "servers": [
                {
                    "serverId": s.server_id,
                    "transport": s.transport,
                    "connectionState": s.connection_state,
                    "trustState": s.trust_state,
                }
                for s in self._servers.values()
            ],
        }

    async def invoke(
        self,
        capability_id: str,
        arguments: dict[str, Any],
        *,
        context: InvocationContext,
    ) -> Any:
        if "::" not in capability_id:
            raise KeyError(f"Invalid MCP capability ID '{capability_id}'")
        server_id, tool_name = capability_id.split("::", 1)
        srv = self._servers.get(server_id)
        if srv is None:
            raise KeyError(f"MCP server '{server_id}' not found")

        clean_target = self._validate_server_ready_for_io(srv)
        if srv.allowed_tools and tool_name not in srv.allowed_tools:
            raise PermissionError(f"Tool '{tool_name}' is not in server allowedTools allowlist")
        timeout_s = self._effective_timeout_s(srv)
        headers = await self._build_http_headers(srv) if srv.transport == "streamable_http" else {}

        async def _call() -> Any:
            async with AsyncExitStack() as stack:
                read_stream, write_stream = await self._open_streams(stack, srv, clean_target, headers)
                from mcp.client.session import ClientSession

                session = await stack.enter_async_context(
                    ClientSession(
                        read_stream,
                        write_stream,
                        read_timeout_seconds=_mcp_read_timeout_arg(ClientSession, timeout_s),
                    )
                )
                await asyncio.wait_for(session.initialize(), timeout=timeout_s)
                result = await asyncio.wait_for(
                    session.call_tool(
                        tool_name,
                        arguments=arguments,
                        read_timeout_seconds=_mcp_read_timeout_arg(ClientSession, timeout_s),
                    ),
                    timeout=timeout_s,
                )
                return result

        task = asyncio.create_task(_call())
        self._active_calls[context.invocation_id] = task
        try:
            call_res = await task
            srv.connection_state = "connected"
            srv.last_error = None
            await self.persist_server_state(srv)
        except Exception as exc:
            srv.connection_state = "degraded"
            srv.last_error = str(exc)[:300]
            await self.persist_server_state(srv, emit_event=True)
            raise
        finally:
            self._active_calls.pop(context.invocation_id, None)

        is_error = bool(getattr(call_res, "isError", False))
        content_items = []
        for item in getattr(call_res, "content", []) or []:
            txt = getattr(item, "text", None)
            if txt is not None:
                content_items.append(redact_detected_secrets(str(txt)))
            elif hasattr(item, "model_dump"):
                content_items.append(json.loads(redact_detected_secrets(json.dumps(item.model_dump()))))
            else:
                content_items.append(redact_detected_secrets(str(item)))

        structured = getattr(call_res, "structuredContent", None)
        payload = {
            "isError": is_error,
            "content": content_items,
            "structuredContent": structured,
        }
        raw_json = json.dumps(payload, ensure_ascii=False)
        if len(raw_json.encode("utf-8")) > MAX_MCP_RESPONSE_BYTES:
            raise ValueError(f"MCP tool '{capability_id}' output exceeded {MAX_MCP_RESPONSE_BYTES} bytes")
        if is_error:
            raise RuntimeError(f"MCP tool '{tool_name}' returned error: {' '.join(content_items)[:240]}")
        return payload

    async def cancel(self, invocation_id: str) -> None:
        task = self._active_calls.get(invocation_id)
        if task is not None and not task.done():
            task.cancel()

    async def shutdown(self) -> None:
        for inv_id in list(self._active_calls.keys()):
            await self.cancel(inv_id)
        for sid_set in list(self._active_stdio_sessions.values()):
            for sid in list(sid_set):
                if self._supervisor is not None:
                    try:
                        await self._supervisor.terminate(sid, grace_ms=250)
                    except Exception:
                        pass
        self._active_stdio_sessions.clear()
