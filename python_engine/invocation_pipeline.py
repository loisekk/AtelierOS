"""Phase 6 Scoped Tool Invocation Pipeline integrated with single-use actionDigest approvals."""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable

from adapters.base import make_runtime_event
from approvals import ApprovalGateService
from capability_registry import (
    CapabilityManifest,
    CapabilityRegistry,
    InvocationContext,
    RunCapabilitySnapshot,
)
from memory_security import redact_detected_secrets
from policy import (
    PolicyEngine,
    classify_action,
    resolve_within_workspace,
)
from supervisor_client import SupervisorClientProtocol

MAX_INPUT_ARGS_BYTES = 128 * 1024
MAX_OUTPUT_BYTES = 128 * 1024


class ToolPipelineError(RuntimeError):
    def __init__(self, code: str, message: str, *, details: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}


@dataclass(frozen=True)
class ToolInvocationResult:
    ok: bool
    capability_id: str
    invocation_id: str
    action_digest: str
    snapshot_digest: str
    output: Any = None
    error_code: str | None = None
    error_message: str | None = None
    approval_id: str | None = None
    latency_ms: int = 0
    redacted: bool = False


def _jsonschema_validate(instance: Any, schema: dict[str, Any], *, label: str) -> None:
    import jsonschema  # Lazy import keeping top-level python startup < 1s

    try:
        jsonschema.validate(instance=instance, schema=schema)
    except jsonschema.ValidationError as exc:
        raise ToolPipelineError(
            "schema_validation_failed",
            f"{label} failed JSON Schema validation: {exc.message}",
        ) from exc
    except jsonschema.SchemaError as exc:
        raise ToolPipelineError(
            "invalid_tool_schema",
            f"{label} has invalid schema definition: {exc.message}",
        ) from exc


def _extract_path_candidates(arguments: dict[str, Any]) -> list[str]:
    found: list[str] = []
    for key in ("path", "filePath", "targetPath", "dir", "directory", "cwd"):
        val = arguments.get(key)
        if isinstance(val, str) and val.strip():
            found.append(val.strip())
    paths_val = arguments.get("paths")
    if isinstance(paths_val, list):
        for item in paths_val:
            if isinstance(item, str) and item.strip():
                found.append(item.strip())
    return found


def _manifest_to_policy_kind(manifest: CapabilityManifest) -> str:
    if manifest.kind == "mcp":
        return "mcp"
    if manifest.risk_class == "read_only_local":
        return "read"
    if manifest.risk_class == "read_only_external":
        return "fetch"
    if manifest.risk_class == "workspace_write":
        return "edit"
    if manifest.risk_class in ("process_exec", "destructive"):
        return "execute"
    if manifest.risk_class == "external_write":
        return "http"
    return "other"


class ToolInvocationPipeline:
    """Single mandatory choke point for every capability/tool execution in AtelierOS."""

    def __init__(
        self,
        *,
        registry: CapabilityRegistry,
        approval_gate: ApprovalGateService | None = None,
        policy_engine: PolicyEngine | None = None,
        supervisor: SupervisorClientProtocol | None = None,
    ) -> None:
        self._registry = registry
        self._policy = policy_engine or PolicyEngine()
        self._supervisor = supervisor
        self._approvals = approval_gate or ApprovalGateService(
            supervisor=supervisor, policy_engine=self._policy
        )
        self._active_invocations: dict[str, tuple[str, asyncio.Task[Any]]] = {}

    async def invoke(
        self,
        *,
        snapshot: RunCapabilitySnapshot,
        capability_id: str,
        arguments: dict[str, Any],
        session_id: str,
        approval_id: str | None = None,
        approval_waiter: Callable[[dict[str, Any]], Awaitable[dict[str, Any]]] | None = None,
        timeout_ms_override: int | None = None,
    ) -> ToolInvocationResult:
        t0 = time.monotonic()
        invocation_id = f"inv_{uuid.uuid4().hex[:16]}"

        # 1. Immutable run snapshot lookup
        manifest = snapshot.get_manifest(capability_id)
        if manifest is None:
            await self._emit_audit(
                event_type="tool.invocation.denied",
                snapshot=snapshot,
                session_id=session_id,
                capability_id=capability_id,
                payload={"reason": "not_in_run_snapshot", "snapshotDigest": snapshot.snapshot_digest},
            )
            raise ToolPipelineError(
                "capability_not_authorized",
                f"Capability '{capability_id}' is not permitted in run snapshot '{snapshot.run_id}'",
            )

        provider = self._registry.get_provider_for_capability(capability_id)
        if provider is None:
            raise ToolPipelineError(
                "provider_missing",
                f"No provider registered for capability '{capability_id}'",
            )

        # 2. Argument size + JSON Schema validation
        if not isinstance(arguments, dict):
            raise ToolPipelineError("invalid_arguments", "Tool arguments must be a JSON object")
        encoded_args = json.dumps(arguments, sort_keys=True, ensure_ascii=False)
        if len(encoded_args.encode("utf-8")) > MAX_INPUT_ARGS_BYTES:
            raise ToolPipelineError(
                "arguments_too_large",
                f"Tool arguments exceed {MAX_INPUT_ARGS_BYTES} bytes",
            )
        _jsonschema_validate(arguments, manifest.input_schema, label=capability_id)

        # 3. Path containment & agent workspace root verification
        raw_paths = _extract_path_candidates(arguments)
        canonical_paths: list[str] = []
        allowed_roots = snapshot.profile.allowed_workspace_roots or [snapshot.workspace_root]
        for raw_path in raw_paths:
            matched_any = False
            best_resolved = ""
            for root in allowed_roots:
                resolved, inside = resolve_within_workspace(root, raw_path)
                best_resolved = resolved
                if inside:
                    matched_any = True
                    break
            if not matched_any:
                await self._emit_audit(
                    event_type="tool.invocation.denied",
                    snapshot=snapshot,
                    session_id=session_id,
                    capability_id=capability_id,
                    payload={"reason": "path_escape_blocked", "rawPath": raw_path},
                )
                raise ToolPipelineError(
                    "workspace_containment_denied",
                    f"Path '{raw_path}' escapes authorized workspace roots",
                )
            canonical_paths.append(best_resolved)

        # 4. Authoritative policy + digest classification (never trust server annotations)
        tool_call = {
            "kind": _manifest_to_policy_kind(manifest),
            "name": capability_id,
            "title": f"{manifest.capability_id} v{manifest.version}",
            "locations": [{"path": p} for p in canonical_paths],
            "rawInput": {
                "capabilityId": manifest.capability_id,
                "providerId": manifest.provider_id,
                "serverId": manifest.source_ref,
                "toolName": manifest.name,
                "version": manifest.version,
                "arguments": arguments,
            },
        }
        classified = classify_action(
            agent_id=snapshot.agent_id,
            run_id=snapshot.run_id,
            session_id=session_id,
            workspace_root=snapshot.workspace_root,
            tool_call=tool_call,
        )

        # 5. Grant & authoritative manifest approval policy evaluation
        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        policy_cfg = self._policy.parse_profile({"profile": snapshot.profile.default_approval_level})
        # Integration/MCP capabilities already cleared the default-deny agent/subagent intersection
        # in CapabilityRegistry; allow their external scope unless profile is strictly read_only
        # while still enforcing grant / JIT approval gates below.
        if (
            snapshot.profile.default_approval_level != "read_only"
            and manifest.kind in ("extension", "mcp")
            and classified.scope in ("network_egress", "external_integrations")
            and classified.scope not in policy_cfg.denied_scopes
            and classified.scope not in policy_cfg.allowed_scopes
        ):
            policy_cfg.allowed_scopes.append(classified.scope)
        policy_decision = self._policy.evaluate(policy_cfg, classified)

        if manifest.approval_policy == "deny" or policy_decision.decision == "deny":
            await self._emit_audit(
                event_type="tool.invocation.denied",
                snapshot=snapshot,
                session_id=session_id,
                capability_id=capability_id,
                payload={"reason": policy_decision.reason, "actionDigest": classified.action_digest},
            )
            raise ToolPipelineError("policy_denied", policy_decision.reason)

        matching_grant = next(
            (
                g
                for g in snapshot.grants
                if g.matches(
                    manifest=manifest,
                    agent_id=snapshot.agent_id,
                    workspace_root=snapshot.workspace_root,
                    operation=manifest.name,
                    target_paths=canonical_paths,
                    now_iso=now_iso,
                )
            ),
            None,
        )

        requires_jit_approval = False
        if manifest.approval_policy == "always_approve" or manifest.risk_class in (
            "destructive",
            "sensitive_access",
            "external_write",
        ):
            requires_jit_approval = True
        elif manifest.approval_policy == "grant_or_approve":
            if matching_grant is None and policy_decision.decision != "allow_auto":
                requires_jit_approval = True
        elif manifest.approval_policy == "auto_allow":
            if classified.touches_sensitive_path or not classified.all_targets_inside_workspace:
                requires_jit_approval = True

        # 6. Single-use exact actionDigest approval consumption when required
        consumed_approval_id: str | None = None
        if requires_jit_approval:
            active_apr_id = approval_id
            if active_apr_id is None:
                created_apr = await self._approvals.create_explicit_approval(
                    agent_id=snapshot.agent_id,
                    run_id=snapshot.run_id,
                    session_id=session_id,
                    workspace_root=snapshot.workspace_root,
                    classified=classified,
                    task_id=snapshot.task_id,
                )
                active_apr_id = str(created_apr["id"])
                if approval_waiter is None:
                    await self._emit_audit(
                        event_type="tool.invocation.approval_required",
                        snapshot=snapshot,
                        session_id=session_id,
                        capability_id=capability_id,
                        payload={
                            "approvalId": active_apr_id,
                            "actionDigest": classified.action_digest,
                            "riskClass": manifest.risk_class,
                        },
                    )
                    raise ToolPipelineError(
                        "approval_required",
                        f"Human approval required for capability '{capability_id}' (approvalId='{active_apr_id}')",
                        details={
                            "approvalId": active_apr_id,
                            "actionDigest": classified.action_digest,
                            "riskClass": manifest.risk_class,
                        },
                    )
                decision_rec = await approval_waiter(created_apr)
                if decision_rec.get("decision") != "approved":
                    raise ToolPipelineError(
                        "approval_denied",
                        f"Approval '{active_apr_id}' was '{decision_rec.get('decision')}'",
                    )

            try:
                await self._approvals.consume_approved_action(
                    approval_id=active_apr_id,
                    agent_id=snapshot.agent_id,
                    session_id=session_id,
                    workspace_root=snapshot.workspace_root,
                    action_digest=classified.action_digest,
                )
            except Exception as exc:
                await self._emit_audit(
                    event_type="tool.invocation.denied",
                    snapshot=snapshot,
                    session_id=session_id,
                    capability_id=capability_id,
                    payload={
                        "reason": "approval_consume_rejected",
                        "approvalId": active_apr_id,
                        "actionDigest": classified.action_digest,
                        "detail": str(exc),
                    },
                )
                raise ToolPipelineError(
                    "approval_consume_rejected",
                    f"Single-use approval validation failed: {exc}",
                ) from exc
            consumed_approval_id = active_apr_id
            await self._emit_audit(
                event_type="tool.invocation.approved",
                snapshot=snapshot,
                session_id=session_id,
                capability_id=capability_id,
                payload={"approvalId": consumed_approval_id, "actionDigest": classified.action_digest},
            )

        # 7. Execute provider with bounded timeout + cancellation handle
        ctx = InvocationContext(
            invocation_id=invocation_id,
            agent_id=snapshot.agent_id,
            run_id=snapshot.run_id,
            session_id=session_id,
            task_id=snapshot.task_id,
            workspace_root=snapshot.workspace_root,
            action_digest=classified.action_digest,
            snapshot_digest=snapshot.snapshot_digest,
            approval_id=consumed_approval_id,
            grant_id=matching_grant.grant_id if matching_grant else None,
            allowed_skills=tuple(snapshot.profile.allowed_skills),
        )
        timeout_s = max(0.5, (timeout_ms_override or manifest.timeout_ms) / 1000.0)
        task = asyncio.create_task(provider.invoke(capability_id, arguments, context=ctx))
        self._active_invocations[invocation_id] = (capability_id, task)
        try:
            raw_result = await asyncio.wait_for(task, timeout=timeout_s)
        except asyncio.TimeoutError as exc:
            await provider.cancel(invocation_id)
            latency_ms = int((time.monotonic() - t0) * 1000)
            await self._emit_audit(
                event_type="tool.invocation.failed",
                snapshot=snapshot,
                session_id=session_id,
                capability_id=capability_id,
                payload={"reason": "timeout", "timeoutMs": int(timeout_s * 1000), "latencyMs": latency_ms},
            )
            raise ToolPipelineError(
                "invocation_timeout",
                f"Capability '{capability_id}' timed out after {int(timeout_s * 1000)} ms",
            ) from exc
        except asyncio.CancelledError:
            await provider.cancel(invocation_id)
            await self._emit_audit(
                event_type="tool.invocation.cancelled",
                snapshot=snapshot,
                session_id=session_id,
                capability_id=capability_id,
                payload={"invocationId": invocation_id},
            )
            raise
        except Exception as exc:
            latency_ms = int((time.monotonic() - t0) * 1000)
            await self._emit_audit(
                event_type="tool.invocation.failed",
                snapshot=snapshot,
                session_id=session_id,
                capability_id=capability_id,
                payload={"reason": str(exc)[:300], "latencyMs": latency_ms},
            )
            raise ToolPipelineError(
                "provider_execution_failed",
                f"Capability '{capability_id}' failed: {exc}",
            ) from exc
        finally:
            self._active_invocations.pop(invocation_id, None)

        # 8. Output schema validation, size cap & secret redaction
        serialized_out = json.dumps(raw_result, ensure_ascii=False, default=str)
        if len(serialized_out.encode("utf-8")) > MAX_OUTPUT_BYTES:
            raise ToolPipelineError(
                "output_too_large",
                f"Capability '{capability_id}' response exceeded {MAX_OUTPUT_BYTES} bytes",
            )
        redacted_text = redact_detected_secrets(serialized_out)
        was_redacted = redacted_text != serialized_out
        clean_result = json.loads(redacted_text) if was_redacted else raw_result

        if manifest.output_schema is not None and isinstance(clean_result, dict):
            # MCP CallToolResult envelopes return structured payloads under structuredContent per MCP spec.
            schema_target: Any = clean_result
            if manifest.kind == "mcp" and "structuredContent" in clean_result:
                schema_target = clean_result.get("structuredContent")
                if schema_target is None:
                    raise ToolPipelineError(
                        "schema_validation_failed",
                        f"{capability_id}.output missing structuredContent required by output_schema",
                    )
            _jsonschema_validate(schema_target, manifest.output_schema, label=f"{capability_id}.output")

        latency_ms = int((time.monotonic() - t0) * 1000)

        # 9. Durable audit event
        await self._emit_audit(
            event_type="tool.invocation.completed",
            snapshot=snapshot,
            session_id=session_id,
            capability_id=capability_id,
            payload={
                "invocationId": invocation_id,
                "version": manifest.version,
                "actionDigest": classified.action_digest,
                "snapshotDigest": snapshot.snapshot_digest,
                "approvalId": consumed_approval_id,
                "grantId": matching_grant.grant_id if matching_grant else None,
                "latencyMs": latency_ms,
                "redacted": was_redacted,
            },
            redacted=was_redacted,
        )

        return ToolInvocationResult(
            ok=True,
            capability_id=capability_id,
            invocation_id=invocation_id,
            action_digest=classified.action_digest,
            snapshot_digest=snapshot.snapshot_digest,
            output=clean_result,
            approval_id=consumed_approval_id,
            latency_ms=latency_ms,
            redacted=was_redacted,
        )

    async def cancel_invocation(self, invocation_id: str) -> bool:
        pair = self._active_invocations.get(invocation_id)
        if not pair:
            return False
        cap_id, task = pair
        provider = self._registry.get_provider_for_capability(cap_id)
        task.cancel()
        if provider is not None:
            await provider.cancel(invocation_id)
        return True

    async def _emit_audit(
        self,
        *,
        event_type: str,
        snapshot: RunCapabilitySnapshot,
        session_id: str,
        capability_id: str,
        payload: dict[str, Any],
        redacted: bool = False,
    ) -> None:
        if self._supervisor is None or not hasattr(self._supervisor, "db_append_event"):
            return
        ev = make_runtime_event(
            event_type=event_type,
            agent_id=snapshot.agent_id,
            session_id=session_id,
            run_id=snapshot.run_id,
            task_id=snapshot.task_id,
            correlation_id=snapshot.task_id or session_id,
            source="invocation_pipeline",
            payload={"capabilityId": capability_id, **payload},
        )
        db_row = {
            "eventId": ev["eventId"],
            "schemaVersion": ev["schemaVersion"],
            "correlationId": ev["correlationId"],
            "agentId": ev["agentId"],
            "runId": snapshot.run_id,
            "sessionId": session_id,
            "taskId": snapshot.task_id,
            "eventType": ev["type"],
            "source": ev["source"],
            "occurredAt": ev["occurredAt"],
            "payloadJson": json.dumps(ev.get("payload") or {}),
            "redacted": bool(redacted),
        }
        try:
            await self._supervisor.db_append_event(db_row)
        except Exception:
            pass
