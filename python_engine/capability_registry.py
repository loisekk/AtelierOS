"""Phase 6 Modular Capability Registry, Agent Profiles & Immutable Run Snapshots."""

from __future__ import annotations

import hashlib
import json
import os
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal, Protocol

from supervisor_client import SupervisorClientProtocol

CapabilityKind = Literal["builtin", "mcp", "knowledge", "provider", "extension"]
CapabilityRiskClass = Literal[
    "read_only_local",
    "read_only_external",
    "workspace_write",
    "process_exec",
    "external_write",
    "destructive",
    "sensitive_access",
]
ApprovalPolicy = Literal["auto_allow", "grant_or_approve", "always_approve", "deny"]

MAX_SCHEMA_BYTES = 64 * 1024
MAX_DESCRIPTION_CHARS = 512


def validate_tool_schema(schema: dict[str, Any], *, label: str = "inputSchema") -> dict[str, Any]:
    if not isinstance(schema, dict):
        raise ValueError(f"{label} must be a JSON object")
    encoded = json.dumps(schema, sort_keys=True)
    if len(encoded.encode("utf-8")) > MAX_SCHEMA_BYTES:
        raise ValueError(f"{label} exceeds maximum schema size ({MAX_SCHEMA_BYTES} bytes)")
    root_type = schema.get("type")
    if root_type != "object":
        raise ValueError(f"{label} root must declare 'type': 'object' (got {root_type!r})")
    props = schema.get("properties")
    if props is not None and not isinstance(props, dict):
        raise ValueError(f"{label} 'properties' must be an object")
    required = schema.get("required")
    if required is not None:
        if not isinstance(required, list) or not all(isinstance(r, str) for r in required):
            raise ValueError(f"{label} 'required' must be an array of strings")
    return schema


def sanitize_untrusted_description(raw: str) -> str:
    cleaned = " ".join(raw.replace("\r", " ").replace("\n", " ").split())
    return cleaned[:MAX_DESCRIPTION_CHARS]


@dataclass(frozen=True)
class CapabilityManifest:
    capability_id: str
    provider_id: str
    kind: CapabilityKind
    name: str
    display_name: str
    description: str
    version: str
    input_schema: dict[str, Any]
    source_ref: str
    risk_class: CapabilityRiskClass
    approval_policy: ApprovalPolicy
    output_schema: dict[str, Any] | None = None
    trust_state: str = "trusted"
    availability: str = "ready"
    required_scopes: tuple[str, ...] = ()
    timeout_ms: int = 30_000
    enabled: bool = True
    untrusted_hints: dict[str, Any] = field(default_factory=dict)  # Never used for authorization

    def validate(self) -> None:
        if not self.capability_id or len(self.capability_id) > 96:
            raise ValueError(f"Invalid capability_id: {self.capability_id!r}")
        validate_tool_schema(self.input_schema, label=f"{self.capability_id}.inputSchema")
        if self.output_schema is not None:
            validate_tool_schema(self.output_schema, label=f"{self.capability_id}.outputSchema")

    def to_db_record(self, *, now_iso: str | None = None) -> dict[str, Any]:
        ts = now_iso or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        return {
            "capabilityId": self.capability_id,
            "providerId": self.provider_id,
            "kind": self.kind,
            "name": self.name,
            "displayName": self.display_name,
            "description": sanitize_untrusted_description(self.description),
            "version": self.version,
            "inputSchemaJson": json.dumps(self.input_schema, sort_keys=True),
            "outputSchemaJson": (
                json.dumps(self.output_schema, sort_keys=True) if self.output_schema is not None else None
            ),
            "sourceRef": self.source_ref,
            "trustState": self.trust_state,
            "availability": self.availability,
            "requiredScopesJson": json.dumps(list(self.required_scopes)),
            "riskClass": self.risk_class,
            "approvalPolicy": self.approval_policy,
            "timeoutMs": max(500, min(300_000, int(self.timeout_ms))),
            "enabled": bool(self.enabled),
            "updatedAt": ts,
        }

    def to_model_tool_spec(self) -> dict[str, Any]:
        return {
            "type": "function",
            "function": {
                "name": self.capability_id,
                "description": sanitize_untrusted_description(self.description),
                "parameters": self.input_schema,
            },
        }


@dataclass(frozen=True)
class InvocationContext:
    invocation_id: str
    agent_id: str
    run_id: str
    session_id: str
    task_id: str | None
    workspace_root: str
    action_digest: str
    snapshot_digest: str
    approval_id: str | None = None
    grant_id: str | None = None
    allowed_skills: tuple[str, ...] = ()


class CapabilityProvider(Protocol):
    provider_id: str

    async def discover_capabilities(self) -> list[CapabilityManifest]: ...
    async def probe_availability(self) -> dict[str, Any]: ...
    async def invoke(
        self,
        capability_id: str,
        arguments: dict[str, Any],
        *,
        context: InvocationContext,
    ) -> Any: ...
    async def cancel(self, invocation_id: str) -> None: ...
    async def shutdown(self) -> None: ...


@dataclass
class AgentCapabilityProfile:
    """Deny-by-default agent capability profile."""

    agent_id: str
    allowed_capabilities: list[str] = field(default_factory=list)
    denied_capabilities: list[str] = field(default_factory=list)
    allowed_mcp_servers: list[str] = field(default_factory=list)
    allowed_mcp_tools: list[str] = field(default_factory=list)
    allowed_skills: list[str] = field(default_factory=list)
    allowed_memory_scopes: list[str] = field(default_factory=lambda: ["project", "agent_private"])
    allowed_workspace_roots: list[str] = field(default_factory=list)
    default_approval_level: str = "workspace_approve_writes"

    def permits_manifest(self, manifest: CapabilityManifest) -> tuple[bool, str]:
        if not manifest.enabled or manifest.availability != "ready":
            return False, f"Capability '{manifest.capability_id}' is disabled or unavailable"
        if manifest.trust_state in ("blocked", "revoked"):
            return False, f"Capability '{manifest.capability_id}' trustState is '{manifest.trust_state}'"
        if manifest.approval_policy == "deny":
            return False, f"Capability '{manifest.capability_id}' policy is 'deny'"
        if manifest.capability_id in self.denied_capabilities or manifest.name in self.denied_capabilities:
            return False, f"Capability '{manifest.capability_id}' explicitly denied by profile"

        # Deny-by-default check
        if manifest.kind == "mcp":
            # source_ref stores server_id for MCP capabilities
            server_allowed = manifest.source_ref in self.allowed_mcp_servers
            explicitly_allowed = (
                manifest.capability_id in self.allowed_capabilities
                or manifest.capability_id in self.allowed_mcp_tools
                or (server_allowed and manifest.name in self.allowed_mcp_tools)
            )
            if not explicitly_allowed:
                return (
                    False,
                    f"MCP tool '{manifest.capability_id}' denied (must explicitly allow server + tool)",
                )
        else:
            if manifest.capability_id not in self.allowed_capabilities:
                return (
                    False,
                    f"Capability '{manifest.capability_id}' not listed in agent allowedCapabilities",
                )
        return True, "allowed"

    def to_db_record(self, *, now_iso: str | None = None) -> dict[str, Any]:
        ts = now_iso or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        merged_caps = list(dict.fromkeys([*self.allowed_capabilities, *self.allowed_mcp_tools]))
        return {
            "agentId": self.agent_id,
            "allowedCapabilitiesJson": json.dumps(merged_caps),
            "deniedCapabilitiesJson": json.dumps(self.denied_capabilities),
            "allowedMcpServersJson": json.dumps(self.allowed_mcp_servers),
            "allowedSkillsJson": json.dumps(self.allowed_skills),
            "allowedMemoryScopesJson": json.dumps(self.allowed_memory_scopes),
            "allowedWorkspaceRootsJson": json.dumps(self.allowed_workspace_roots),
            "defaultApprovalLevel": self.default_approval_level,
            "updatedAt": ts,
        }

    @classmethod
    def from_db_record(cls, raw: dict[str, Any]) -> AgentCapabilityProfile:
        def _load_list(key: str, default: list[str] | None = None) -> list[str]:
            val = raw.get(key)
            if isinstance(val, list):
                return [str(x) for x in val]
            if isinstance(val, str) and val.strip():
                try:
                    loaded = json.loads(val)
                    if isinstance(loaded, list):
                        return [str(x) for x in loaded]
                except Exception:
                    pass
            return list(default or [])

        return cls(
            agent_id=str(raw["agentId"]),
            allowed_capabilities=_load_list("allowedCapabilitiesJson"),
            denied_capabilities=_load_list("deniedCapabilitiesJson"),
            allowed_mcp_servers=_load_list("allowedMcpServersJson"),
            allowed_skills=_load_list("allowedSkillsJson"),
            allowed_memory_scopes=_load_list("allowedMemoryScopesJson", ["project", "agent_private"]),
            allowed_workspace_roots=_load_list("allowedWorkspaceRootsJson"),
            default_approval_level=str(raw.get("defaultApprovalLevel") or "workspace_approve_writes"),
        )


@dataclass(frozen=True)
class CapabilityGrant:
    grant_id: str
    capability_id: str
    provider_version: str
    agent_id: str
    workspace_root: str
    allowed_operations: tuple[str, ...]
    resource_scope: str
    approval_policy: str
    granted_by: str
    revoked_at: str | None = None
    expires_at: str | None = None

    def matches(
        self,
        *,
        manifest: CapabilityManifest,
        agent_id: str,
        workspace_root: str,
        operation: str,
        target_paths: list[str],
        now_iso: str,
    ) -> bool:
        if self.revoked_at is not None:
            return False
        if self.expires_at is not None and self.expires_at <= now_iso:
            return False
        if self.agent_id != agent_id or self.capability_id != manifest.capability_id:
            return False
        if self.provider_version != manifest.version:
            return False
        def _canon_norm(p: str) -> str:
            # Resolve Windows 8.3 short paths (e.g. RUNNER~1 vs runneradmin) and junctions to match pipeline paths.
            return os.path.normpath(os.path.realpath(p)).rstrip("/\\").lower()

        grant_ws = _canon_norm(self.workspace_root)
        req_ws = _canon_norm(workspace_root)
        if grant_ws != req_ws:
            return False
        if self.allowed_operations and operation not in self.allowed_operations and "*" not in self.allowed_operations:
            return False
        if self.resource_scope != "*" and target_paths:
            scope_norm = _canon_norm(self.resource_scope)
            for tp in target_paths:
                tp_norm = _canon_norm(tp)
                if tp_norm != scope_norm and not tp_norm.startswith(scope_norm + os.sep):
                    return False
        return True

    @classmethod
    def from_db_record(cls, raw: dict[str, Any]) -> CapabilityGrant:
        ops_raw = raw.get("allowedOperationsJson", "[]")
        try:
            ops = tuple(str(x) for x in json.loads(ops_raw)) if isinstance(ops_raw, str) else tuple(ops_raw)
        except Exception:
            ops = ()
        return cls(
            grant_id=str(raw["id"]),
            capability_id=str(raw["capabilityId"]),
            provider_version=str(raw["providerVersion"]),
            agent_id=str(raw["agentId"]),
            workspace_root=str(raw["workspaceRoot"]),
            allowed_operations=ops,
            resource_scope=str(raw.get("resourceScope") or "*"),
            approval_policy=str(raw.get("approvalPolicy") or "grant_or_approve"),
            granted_by=str(raw.get("grantedBy") or "user"),
            revoked_at=raw.get("revokedAt"),
            expires_at=raw.get("expiresAt"),
        )


@dataclass(frozen=True)
class RunCapabilitySnapshot:
    """Immutable run-scoped capability lock computed once at run start."""

    run_id: str
    agent_id: str
    task_id: str | None
    workspace_root: str
    snapshot_digest: str
    profile: AgentCapabilityProfile
    manifests: dict[str, CapabilityManifest]
    grants: tuple[CapabilityGrant, ...]
    created_at: str

    def get_manifest(self, capability_id: str) -> CapabilityManifest | None:
        return self.manifests.get(capability_id)

    def to_model_tool_specs(self) -> list[dict[str, Any]]:
        return [
            self.manifests[k].to_model_tool_spec()
            for k in sorted(self.manifests.keys())
        ]


class CapabilityRegistry:
    """Thread-safe coordinator of modular CapabilityProviders, Profiles, and Run Snapshots."""

    def __init__(self, *, supervisor: SupervisorClientProtocol | None = None) -> None:
        self._supervisor = supervisor
        self._providers: dict[str, CapabilityProvider] = {}
        self._manifests: dict[str, CapabilityManifest] = {}
        self._capability_provider_map: dict[str, str] = {}

    def register_provider(self, provider: CapabilityProvider) -> None:
        self._providers[provider.provider_id] = provider

    def get_provider_for_capability(self, capability_id: str) -> CapabilityProvider | None:
        pid = self._capability_provider_map.get(capability_id)
        if not pid:
            return None
        return self._providers.get(pid)

    async def refresh_capabilities(self, *, persist: bool = True) -> list[CapabilityManifest]:
        new_manifests: dict[str, CapabilityManifest] = {}
        new_map: dict[str, str] = {}
        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

        for pid, provider in sorted(self._providers.items()):
            items = await provider.discover_capabilities()
            for item in items:
                item.validate()
                if item.capability_id in new_manifests:
                    raise ValueError(
                        f"Duplicate capability_id '{item.capability_id}' across providers '{new_map[item.capability_id]}' and '{pid}'"
                    )
                new_manifests[item.capability_id] = item
                new_map[item.capability_id] = pid
                if persist and self._supervisor is not None:
                    await self._supervisor.db_upsert_capability(item.to_db_record(now_iso=now_iso))

        self._manifests = new_manifests
        self._capability_provider_map = new_map
        return list(self._manifests.values())

    async def load_agent_profile(self, agent_id: str) -> AgentCapabilityProfile:
        if self._supervisor is not None:
            raw = await self._supervisor.db_get_agent_capability_profile(agent_id)
            if raw is not None:
                return AgentCapabilityProfile.from_db_record(raw)
        # Strict deny-by-default empty capability profile when unregistered
        return AgentCapabilityProfile(agent_id=agent_id)

    async def build_run_snapshot(
        self,
        *,
        agent_id: str,
        run_id: str,
        workspace_root: str,
        task_id: str | None = None,
        profile_override: AgentCapabilityProfile | None = None,
        persist: bool = True,
    ) -> RunCapabilitySnapshot:
        if not self._manifests:
            await self.refresh_capabilities(persist=persist)
        profile = profile_override or await self.load_agent_profile(agent_id)

        grants: list[CapabilityGrant] = []
        if self._supervisor is not None:
            try:
                raw_grants = await self._supervisor.db_list_capability_grants(agent_id=agent_id)
                grants = [CapabilityGrant.from_db_record(g) for g in raw_grants]
            except Exception:
                grants = []

        selected: dict[str, CapabilityManifest] = {}
        for cid, manifest in sorted(self._manifests.items()):
            permitted, _reason = profile.permits_manifest(manifest)
            if permitted:
                selected[cid] = manifest

        canonical_payload = {
            "runId": run_id,
            "agentId": agent_id,
            "taskId": task_id,
            "workspaceRoot": os.path.normpath(workspace_root),
            "defaultApprovalLevel": profile.default_approval_level,
            "capabilities": [
                {
                    "capabilityId": m.capability_id,
                    "providerId": m.provider_id,
                    "version": m.version,
                    "riskClass": m.risk_class,
                    "approvalPolicy": m.approval_policy,
                    "inputSchema": m.input_schema,
                }
                for m in selected.values()
            ],
            "grantIds": sorted(g.grant_id for g in grants),
        }
        snapshot_json = json.dumps(canonical_payload, sort_keys=True, separators=(",", ":"))
        snapshot_digest = hashlib.sha256(snapshot_json.encode("utf-8")).hexdigest()
        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

        snap = RunCapabilitySnapshot(
            run_id=run_id,
            agent_id=agent_id,
            task_id=task_id,
            workspace_root=workspace_root,
            snapshot_digest=snapshot_digest,
            profile=profile,
            manifests=selected,
            grants=tuple(grants),
            created_at=now_iso,
        )

        if persist and self._supervisor is not None:
            await self._supervisor.db_insert_run_capability_snapshot(
                {
                    "runId": run_id,
                    "agentId": agent_id,
                    "taskId": task_id,
                    "snapshotDigest": snapshot_digest,
                    "snapshotJson": snapshot_json,
                    "createdAt": now_iso,
                }
            )
            try:
                await self._supervisor.db_append_event(
                    {
                        "eventId": f"evt_snap_{snapshot_digest[:16]}",
                        "schemaVersion": 1,
                        "correlationId": task_id or run_id,
                        "agentId": agent_id,
                        "runId": run_id,
                        "sessionId": None,
                        "taskId": task_id,
                        "eventType": "capability.snapshot.locked",
                        "source": "capability_registry",
                        "occurredAt": now_iso,
                        "payloadJson": json.dumps(
                            {
                                "snapshotDigest": snapshot_digest,
                                "capabilityCount": len(selected),
                                "capabilities": list(selected.keys()),
                            }
                        ),
                        "redacted": False,
                    }
                )
            except Exception:
                pass
        return snap

    async def shutdown_all(self) -> None:
        for provider in self._providers.values():
            try:
                await provider.shutdown()
            except Exception:
                pass
