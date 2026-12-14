"""P3-03 Permission profiles, exact-action digests, budgets, and circuit breakers."""

from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
import json
import os
from pathlib import Path
import time
from typing import Any, Literal

from pydantic import BaseModel, Field

PermissionProfile = Literal[
    "read_only",
    "workspace_approve_writes",
    "supervised_auto_edits",
]

PermissionScope = Literal[
    "fs_read",
    "fs_write",
    "shell_exec",
    "network_egress",
    "mcp_tools",
    "external_integrations",
    "projector_control",
]

PERMISSION_SCOPES: tuple[PermissionScope, ...] = (
    "fs_read",
    "fs_write",
    "shell_exec",
    "network_egress",
    "mcp_tools",
    "external_integrations",
    "projector_control",
)

RiskClass = Literal["low", "medium", "high", "critical"]

DEFAULT_PERMISSION_PROFILE: PermissionProfile = "workspace_approve_writes"

_SENSITIVE_FILENAMES = {
    ".env",
    ".env.local",
    ".env.production",
    ".git/config",
    ".git/hooks",
    "id_rsa",
    "id_ed25519",
    ".npmrc",
    ".pypirc",
}

_DESTRUCTIVE_TOKENS = (
    "rm -rf",
    "remove-item",
    "del /f",
    "rmdir /s",
    "git reset --hard",
    "git push --force",
    "git clean -fd",
    "format ",
    "mkfs",
    "shutdown",
    "stop-computer",
)

_NETWORK_TOKENS = (
    "curl ",
    "wget ",
    "invoke-webrequest",
    "invoke-restmethod",
    "nc ",
    "ncat ",
    "ssh ",
    "scp ",
)


def canonicalize_workspace_root(workspace_root: str) -> str:
    return os.path.realpath(os.path.abspath(workspace_root))


def resolve_within_workspace(workspace_root: str, raw_target: str) -> tuple[str, bool]:
    """Resolves a target path safely and returns (canonical_path, inside_workspace)."""
    ws_real = canonicalize_workspace_root(workspace_root)
    candidate = Path(raw_target.strip())
    if not candidate.is_absolute():
        candidate = Path(ws_real) / candidate
    resolved = os.path.realpath(os.path.abspath(str(candidate)))
    try:
        common = os.path.commonpath([os.path.normcase(ws_real), os.path.normcase(resolved)])
        inside = common == os.path.normcase(ws_real)
    except ValueError:
        inside = False
    return resolved, inside


def _extract_target_paths(tool_call: dict[str, Any]) -> list[str]:
    targets: list[str] = []
    locations = tool_call.get("locations")
    if isinstance(locations, list):
        for loc in locations:
            if isinstance(loc, dict) and isinstance(loc.get("path"), str) and loc["path"].strip():
                targets.append(loc["path"].strip())
            elif isinstance(loc, str) and loc.strip():
                targets.append(loc.strip())
    raw_input = tool_call.get("rawInput")
    if isinstance(raw_input, dict):
        for key in ("path", "filePath", "file_path", "targetPath", "target_file", "cwd"):
            val = raw_input.get(key)
            if isinstance(val, str) and val.strip():
                targets.append(val.strip())
        for list_key in ("paths", "files"):
            vals = raw_input.get(list_key)
            if isinstance(vals, list):
                for item in vals:
                    if isinstance(item, str) and item.strip():
                        targets.append(item.strip())
    # Preserve order without duplicates
    seen: set[str] = set()
    unique: list[str] = []
    for t in targets:
        if t not in seen:
            seen.add(t)
            unique.append(t)
    return unique


def _extract_command_text(tool_call: dict[str, Any]) -> str | None:
    raw_input = tool_call.get("rawInput")
    if isinstance(raw_input, dict):
        cmd = raw_input.get("command") or raw_input.get("cmd")
        args = raw_input.get("args")
        if isinstance(cmd, str) and cmd.strip():
            if isinstance(args, list) and args:
                return f"{cmd.strip()} {' '.join(str(a) for a in args)}"
            return cmd.strip()
        if isinstance(cmd, list) and cmd:
            return " ".join(str(part) for part in cmd)
    if isinstance(raw_input, str) and raw_input.strip():
        return raw_input.strip()
    return None


def compute_command_digest(command_text: str | None) -> str | None:
    if not command_text or not command_text.strip():
        return None
    normalized = " ".join(command_text.strip().split())
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def compute_action_digest(
    *,
    agent_id: str,
    run_id: str,
    session_id: str,
    workspace_root: str,
    scope: str,
    tool_kind: str,
    canonical_targets: list[str],
    command_digest: str | None,
    raw_input: Any,
) -> str:
    """Produces a canonical single-operation SHA-256 digest bound to agent/run/session/workspace/action."""
    raw_bytes = json.dumps(raw_input, sort_keys=True, ensure_ascii=False, default=str).encode("utf-8")
    payload = {
        "agentId": agent_id,
        "runId": run_id,
        "sessionId": session_id,
        "workspaceRoot": os.path.normcase(canonicalize_workspace_root(workspace_root)),
        "scope": scope,
        "toolKind": tool_kind,
        "canonicalTargets": [os.path.normcase(p) for p in sorted(canonical_targets)],
        "commandDigest": command_digest,
        "rawInputHash": hashlib.sha256(raw_bytes).hexdigest(),
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


@dataclass(slots=True)
class ClassifiedAction:
    scope: PermissionScope
    tool_kind: str
    title: str
    risk_class: RiskClass
    canonical_targets: list[str]
    all_targets_inside_workspace: bool
    touches_sensitive_path: bool
    command_text: str | None
    command_digest: str | None
    action_digest: str
    summary: str


def _is_sensitive_path(path_str: str) -> bool:
    norm = path_str.replace("\\", "/").lower()
    base = norm.rsplit("/", 1)[-1]
    if base in _SENSITIVE_FILENAMES:
        return True
    return any(tok in norm for tok in ("/.git/hooks", "/.git/config", "/.ssh/", "credentials"))


def classify_action(
    *,
    agent_id: str,
    run_id: str,
    session_id: str,
    workspace_root: str,
    tool_call: dict[str, Any],
) -> ClassifiedAction:
    tool_kind = str(tool_call.get("kind") or "other").strip().lower()
    title = str(tool_call.get("title") or tool_call.get("name") or tool_kind).strip()
    raw_targets = _extract_target_paths(tool_call)
    canonical_targets: list[str] = []
    all_inside = True
    touches_sensitive = False
    for raw_path in raw_targets:
        resolved, inside = resolve_within_workspace(workspace_root, raw_path)
        canonical_targets.append(resolved)
        if not inside:
            all_inside = False
        if _is_sensitive_path(resolved):
            touches_sensitive = True

    command_text = _extract_command_text(tool_call)
    command_digest = compute_command_digest(command_text)
    lowered = f"{title} {command_text or ''}".lower()

    # Determine explicit permission scope
    if tool_kind in ("read", "search", "list", "think") and not command_text:
        scope: PermissionScope = "fs_read"
    elif tool_kind in ("edit", "write", "delete", "move", "create"):
        scope = "fs_write"
    elif tool_kind in ("execute", "bash", "shell", "command") or command_text:
        if any(tok in lowered for tok in _NETWORK_TOKENS):
            scope = "network_egress"
        else:
            scope = "shell_exec"
    elif tool_kind in ("fetch", "http", "web", "browser"):
        scope = "network_egress"
    elif "mcp" in tool_kind or "mcp" in title.lower():
        scope = "mcp_tools"
    elif "projector" in tool_kind or "projector" in title.lower():
        scope = "projector_control"
    else:
        scope = "external_integrations"

    # Compute conservative risk class
    risk: RiskClass = "medium"
    if not all_inside or touches_sensitive or any(tok in lowered for tok in _DESTRUCTIVE_TOKENS):
        risk = "critical"
    elif scope in ("shell_exec", "network_egress", "external_integrations"):
        risk = "high"
    elif scope == "fs_read":
        risk = "low" if all_inside else "high"
    elif scope in ("fs_write", "mcp_tools", "projector_control"):
        risk = "medium"

    digest = compute_action_digest(
        agent_id=agent_id,
        run_id=run_id,
        session_id=session_id,
        workspace_root=workspace_root,
        scope=scope,
        tool_kind=tool_kind,
        canonical_targets=canonical_targets,
        command_digest=command_digest,
        raw_input=tool_call.get("rawInput"),
    )
    target_preview = ", ".join(canonical_targets[:3]) if canonical_targets else (command_text or title)
    summary = f"[{scope}] {title}: {target_preview}"[:240]
    return ClassifiedAction(
        scope=scope,
        tool_kind=tool_kind,
        title=title,
        risk_class=risk,
        canonical_targets=canonical_targets,
        all_targets_inside_workspace=all_inside,
        touches_sensitive_path=touches_sensitive,
        command_text=command_text,
        command_digest=command_digest,
        action_digest=digest,
        summary=summary,
    )


@dataclass(slots=True)
class PolicyDecision:
    decision: Literal["allow_auto", "require_approval", "deny"]
    reason: str
    classified: ClassifiedAction
    allow_always_permitted: bool = False


class AgentPolicyConfig(BaseModel):
    profile: PermissionProfile = DEFAULT_PERMISSION_PROFILE
    allowed_scopes: list[PermissionScope] = Field(
        default_factory=lambda: ["fs_read", "fs_write", "shell_exec", "mcp_tools"]
    )
    denied_scopes: list[PermissionScope] = Field(default_factory=list)
    allow_out_of_workspace_with_approval: bool = False


class PolicyEngine:
    """Evaluates proposed agent tool/runtime actions against explicit conservative profiles."""

    @staticmethod
    def parse_profile(raw_profile: str | dict[str, Any] | None) -> AgentPolicyConfig:
        if isinstance(raw_profile, dict):
            try:
                return AgentPolicyConfig.model_validate(raw_profile)
            except Exception:
                prof = raw_profile.get("profile")
                if isinstance(prof, str) and prof in ("read_only", "workspace_approve_writes", "supervised_auto_edits"):
                    return AgentPolicyConfig(profile=prof)  # type: ignore[arg-type]
                return AgentPolicyConfig()
        if not raw_profile or not isinstance(raw_profile, str):
            return AgentPolicyConfig()
        raw_str = raw_profile.strip()
        if raw_str in ("read_only", "workspace_approve_writes", "supervised_auto_edits"):
            return AgentPolicyConfig(profile=raw_str)  # type: ignore[arg-type]
        if raw_str.startswith("{"):
            try:
                data = json.loads(raw_str)
                return AgentPolicyConfig.model_validate(data)
            except Exception:
                return AgentPolicyConfig()
        return AgentPolicyConfig()

    def evaluate(self, config: AgentPolicyConfig, action: ClassifiedAction) -> PolicyDecision:
        if action.scope in config.denied_scopes:
            return PolicyDecision(
                decision="deny",
                reason=f"Scope '{action.scope}' is explicitly denied by agent policy.",
                classified=action,
            )

        # Workspace traversal / outside-workspace mutations fail closed by default
        if not action.all_targets_inside_workspace:
            if not config.allow_out_of_workspace_with_approval or config.profile == "read_only":
                return PolicyDecision(
                    decision="deny",
                    reason="Target path escapes canonical workspace root (fail-closed containment).",
                    classified=action,
                )
            return PolicyDecision(
                decision="require_approval",
                reason="Target path lies outside workspace root; requires critical human approval.",
                classified=action,
            )

        if config.profile == "read_only":
            if action.scope == "fs_read" and not action.touches_sensitive_path:
                return PolicyDecision(
                    decision="allow_auto",
                    reason="Read-only profile permits safe in-workspace read.",
                    classified=action,
                )
            return PolicyDecision(
                decision="deny",
                reason=f"Read-only profile denies scope '{action.scope}'.",
                classified=action,
            )

        if action.scope not in config.allowed_scopes and action.scope != "fs_read":
            return PolicyDecision(
                decision="deny",
                reason=f"Scope '{action.scope}' is not in agent's allowed scopes.",
                classified=action,
            )

        if action.scope == "fs_read" and not action.touches_sensitive_path:
            return PolicyDecision(
                decision="allow_auto",
                reason="In-workspace read permitted without human interruption.",
                classified=action,
            )

        if (
            config.profile == "supervised_auto_edits"
            and action.scope == "fs_write"
            and action.all_targets_inside_workspace
            and len(action.canonical_targets) > 0
            and not action.touches_sensitive_path
            and action.risk_class in ("low", "medium")
        ):
            return PolicyDecision(
                decision="allow_auto",
                reason="Supervised auto-edits profile allows bounded in-workspace write (single-op audited).",
                classified=action,
            )

        # workspace_approve_writes (default) or higher-risk actions require exact-action human approval
        return PolicyDecision(
            decision="require_approval",
            reason=f"Action requires single-use human approval (profile={config.profile}, risk={action.risk_class}).",
            classified=action,
        )


class BudgetConfig(BaseModel):
    max_execution_time_s: float = Field(default=300.0, ge=5.0, le=3600.0)
    max_steps: int = Field(default=25, ge=1, le=500)
    max_tool_requests: int = Field(default=40, ge=1, le=1000)
    token_ceiling: int | None = Field(default=None, ge=1)
    gateway_request_budget: int = Field(default=20, ge=0, le=500)
    concurrency_limit: int = Field(default=2, ge=1, le=4)
    retry_budget: int = Field(default=1, ge=0, le=5)
    transcript_bytes_limit: int = Field(default=2 * 1024 * 1024, ge=4096, le=32 * 1024 * 1024)

    @classmethod
    def parse(cls, raw: str | dict[str, Any] | None) -> "BudgetConfig":
        if isinstance(raw, dict):
            try:
                return cls.model_validate(raw)
            except Exception:
                return cls()
        if not raw or not isinstance(raw, str) or not raw.strip().startswith("{"):
            return cls()
        try:
            return cls.model_validate(json.loads(raw))
        except Exception:
            return cls()


@dataclass(slots=True)
class BreakerTrip(Exception):
    code: str
    reason: str
    detail: dict[str, Any] = field(default_factory=dict)
    should_retry: bool = False

    def __str__(self) -> str:
        return f"CircuitBreaker[{self.code}]: {self.reason}"


class ExecutionMonitor:
    """Enforces runtime budgets and circuit breakers for a single task/run."""

    def __init__(
        self,
        *,
        budget: BudgetConfig | None = None,
        repeated_error_limit: int = 3,
        repeated_action_limit: int = 4,
        repeated_tool_failure_limit: int = 3,
    ) -> None:
        self.budget = budget or BudgetConfig()
        self.repeated_error_limit = repeated_error_limit
        self.repeated_action_limit = repeated_action_limit
        self.repeated_tool_failure_limit = repeated_tool_failure_limit

        self.started_monotonic = time.monotonic()
        self.steps = 0
        self.tool_requests = 0
        self.gateway_requests = 0
        self.retries = 0
        self.output_bytes = 0
        self.cancelled = False

        # Honest separation: CLI-native usage stays None if omitted by upstream protocol
        self.cli_native_usage: dict[str, int] | None = None
        self.gateway_api_usage: dict[str, int] = {
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "total_tokens": 0,
        }

        self._last_error: str | None = None
        self._identical_error_streak = 0
        self._last_action_digest: str | None = None
        self._identical_action_streak = 0
        self._consecutive_tool_failures = 0

    def check_time_budget(self) -> None:
        if self.cancelled:
            raise BreakerTrip("agent_cancelled", "Execution cancelled by operator.")
        elapsed = time.monotonic() - self.started_monotonic
        if elapsed > self.budget.max_execution_time_s:
            raise BreakerTrip(
                "task_timeout",
                f"Execution exceeded time budget ({elapsed:.1f}s > {self.budget.max_execution_time_s:.1f}s).",
                {"elapsedS": round(elapsed, 2), "limitS": self.budget.max_execution_time_s},
            )

    def record_step(self, count: int = 1) -> None:
        self.check_time_budget()
        self.steps += count
        if self.steps > self.budget.max_steps:
            raise BreakerTrip(
                "excessive_turns",
                f"Execution exceeded max steps ({self.steps} > {self.budget.max_steps}).",
                {"steps": self.steps, "maxSteps": self.budget.max_steps},
            )

    def record_tool_request(self, action_digest: str | None = None) -> None:
        self.check_time_budget()
        self.tool_requests += 1
        if self.tool_requests > self.budget.max_tool_requests:
            raise BreakerTrip(
                "budget_exhaustion",
                f"Tool request budget exceeded ({self.tool_requests} > {self.budget.max_tool_requests}).",
                {"toolRequests": self.tool_requests, "limit": self.budget.max_tool_requests},
            )
        if action_digest:
            if action_digest == self._last_action_digest:
                self._identical_action_streak += 1
            else:
                self._last_action_digest = action_digest
                self._identical_action_streak = 1
            if self._identical_action_streak >= self.repeated_action_limit:
                raise BreakerTrip(
                    "repeated_identical_actions",
                    f"Repeated identical action stalled {self._identical_action_streak} times.",
                    {"actionDigest": action_digest, "streak": self._identical_action_streak},
                )

    def record_tool_outcome(self, *, ok: bool, error_message: str | None = None) -> None:
        if ok:
            self._consecutive_tool_failures = 0
            self._last_error = None
            self._identical_error_streak = 0
            return
        self._consecutive_tool_failures += 1
        if self._consecutive_tool_failures >= self.repeated_tool_failure_limit:
            raise BreakerTrip(
                "repeated_tool_failures",
                f"Consecutive tool failures reached limit ({self._consecutive_tool_failures}).",
                {"consecutiveFailures": self._consecutive_tool_failures, "lastError": error_message},
            )
        if error_message:
            self.record_error(error_message)

    def record_error(self, message: str) -> None:
        norm = " ".join(message.strip().split())
        if norm == self._last_error:
            self._identical_error_streak += 1
        else:
            self._last_error = norm
            self._identical_error_streak = 1
        if self._identical_error_streak >= self.repeated_error_limit:
            raise BreakerTrip(
                "repeated_identical_errors",
                f"Identical error repeated {self._identical_error_streak} times.",
                {"error": norm[:240], "streak": self._identical_error_streak},
            )

    def record_output_bytes(self, byte_count: int) -> None:
        if byte_count <= 0:
            return
        self.output_bytes += byte_count
        if self.output_bytes > self.budget.transcript_bytes_limit:
            raise BreakerTrip(
                "excessive_output",
                f"Output exceeded transcript budget ({self.output_bytes} > {self.budget.transcript_bytes_limit} bytes).",
                {"outputBytes": self.output_bytes, "limitBytes": self.budget.transcript_bytes_limit},
            )

    def record_gateway_call(self, usage: dict[str, Any] | None = None) -> None:
        self.gateway_requests += 1
        if self.gateway_requests > self.budget.gateway_request_budget:
            raise BreakerTrip(
                "budget_exhaustion",
                f"Gateway request budget exceeded ({self.gateway_requests} > {self.budget.gateway_request_budget}).",
                {"gatewayRequests": self.gateway_requests, "limit": self.budget.gateway_request_budget},
            )
        if isinstance(usage, dict):
            pt = int(usage.get("prompt_tokens") or usage.get("inputTokens") or 0)
            ct = int(usage.get("completion_tokens") or usage.get("outputTokens") or 0)
            tt = int(usage.get("total_tokens") or usage.get("totalTokens") or (pt + ct))
            self.gateway_api_usage["prompt_tokens"] += pt
            self.gateway_api_usage["completion_tokens"] += ct
            self.gateway_api_usage["total_tokens"] += tt
            if self.budget.token_ceiling is not None and self.gateway_api_usage["total_tokens"] > self.budget.token_ceiling:
                raise BreakerTrip(
                    "budget_exhaustion",
                    f"Gateway token ceiling exceeded ({self.gateway_api_usage['total_tokens']} > {self.budget.token_ceiling}).",
                    {"totalTokens": self.gateway_api_usage["total_tokens"], "ceiling": self.budget.token_ceiling},
                )

    def record_cli_usage(self, usage: dict[str, Any] | None) -> None:
        """Records CLI-native telemetry ONLY when actually provided; leaves unknown as None."""
        if not isinstance(usage, dict) or not usage:
            return
        pt = usage.get("inputTokens", usage.get("prompt_tokens"))
        ct = usage.get("outputTokens", usage.get("completion_tokens"))
        tt = usage.get("totalTokens", usage.get("total_tokens"))
        if pt is None and ct is None and tt is None:
            return
        if self.cli_native_usage is None:
            self.cli_native_usage = {"inputTokens": 0, "outputTokens": 0, "totalTokens": 0}
        if isinstance(pt, (int, float)):
            self.cli_native_usage["inputTokens"] += int(pt)
        if isinstance(ct, (int, float)):
            self.cli_native_usage["outputTokens"] += int(ct)
        if isinstance(tt, (int, float)):
            self.cli_native_usage["totalTokens"] += int(tt)
        elif isinstance(pt, (int, float)) or isinstance(ct, (int, float)):
            self.cli_native_usage["totalTokens"] = (
                self.cli_native_usage["inputTokens"] + self.cli_native_usage["outputTokens"]
            )
        if (
            self.budget.token_ceiling is not None
            and self.cli_native_usage["totalTokens"] > self.budget.token_ceiling
        ):
            raise BreakerTrip(
                "budget_exhaustion",
                f"CLI token ceiling exceeded ({self.cli_native_usage['totalTokens']} > {self.budget.token_ceiling}).",
                {"totalTokens": self.cli_native_usage["totalTokens"], "ceiling": self.budget.token_ceiling},
            )

    def record_retry(self) -> None:
        self.retries += 1
        if self.retries > self.budget.retry_budget:
            raise BreakerTrip(
                "too_many_retries",
                f"Retry budget exceeded ({self.retries} > {self.budget.retry_budget}).",
                {"retries": self.retries, "limit": self.budget.retry_budget},
            )

    def record_process_exit(self, exit_code: int | None, *, expected: bool = False) -> None:
        if not expected and exit_code not in (None, 0):
            raise BreakerTrip(
                "unexpected_process_exit",
                f"Runtime process exited unexpectedly with code {exit_code}.",
                {"exitCode": exit_code},
            )

    def snapshot(self) -> dict[str, Any]:
        return {
            "elapsedS": round(time.monotonic() - self.started_monotonic, 3),
            "steps": self.steps,
            "toolRequests": self.tool_requests,
            "gatewayRequests": self.gateway_requests,
            "retries": self.retries,
            "outputBytes": self.output_bytes,
            "cliNativeUsage": self.cli_native_usage,
            "gatewayApiUsage": dict(self.gateway_api_usage) if self.gateway_requests > 0 else None,
        }
