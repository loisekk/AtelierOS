"""Phase 7 Provider-Neutral Usage, Token & Quota Telemetry Engine (P7-06)."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
import shutil
import time
from typing import Any, Awaitable, Callable, Protocol

from supervisor_client import SupervisorClientProtocol

DEFAULT_REFRESH_COOLDOWN_S = 30.0
DEFAULT_CLI_PROBE_TIMEOUT_S = 10.0


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


@dataclass(frozen=True)
class SessionConsumption:
    input_tokens: int | None = None
    output_tokens: int | None = None
    reasoning_tokens: int | None = None
    cached_tokens: int | None = None
    cache_write_tokens: int | None = None
    total_tokens: int | None = None
    model: str | None = None
    session_id: str | None = None
    duration_sec: float | None = None
    cost_usd: float | None = None
    cost_source: str = "unknown"

    def to_dict(self) -> dict[str, Any]:
        return {
            "inputTokens": self.input_tokens,
            "outputTokens": self.output_tokens,
            "reasoningTokens": self.reasoning_tokens,
            "cachedTokens": self.cached_tokens,
            "cacheWriteTokens": self.cache_write_tokens,
            "totalTokens": self.total_tokens,
            "model": self.model,
            "sessionId": self.session_id,
            "durationSec": self.duration_sec,
            "costUsd": self.cost_usd,
            "costSource": self.cost_source,
        }


@dataclass(frozen=True)
class ContextWindowState:
    used_tokens: int | None = None
    max_tokens: int | None = None
    remaining_tokens: int | None = None
    compacted: bool | None = None
    status: str = "Unknown"

    def to_dict(self) -> dict[str, Any]:
        return {
            "usedTokens": self.used_tokens,
            "maxTokens": self.max_tokens,
            "remainingTokens": self.remaining_tokens,
            "compacted": self.compacted,
            "status": self.status,
        }


@dataclass(frozen=True)
class AccountQuotaInfo:
    available: bool = False
    remaining_label: str = "Unknown"
    remaining_fraction: float | None = None
    reset_at: str | None = None
    limit_window: str | None = None
    model_group: str | None = None
    plan_type: str | None = None
    buckets: list[dict[str, Any]] = field(default_factory=list)
    limitation: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "available": self.available,
            "remainingLabel": self.remaining_label,
            "remainingFraction": self.remaining_fraction,
            "resetAt": self.reset_at,
            "limitWindow": self.limit_window,
            "modelGroup": self.model_group,
            "planType": self.plan_type,
            "buckets": self.buckets,
            "limitation": self.limitation,
        }


@dataclass(frozen=True)
class MonetaryBillingInfo:
    spend_usd: float | None = None
    balance_usd: float | None = None
    credits_usd: float | None = None
    billing_source: str = "unknown"
    estimated: bool = False
    local_budget_usd: float | None = None
    local_budget_remaining_usd: float | None = None
    local_budget_label: str = "AtelierOS local budget (not official provider quota)"

    def to_dict(self) -> dict[str, Any]:
        return {
            "spendUsd": self.spend_usd,
            "balanceUsd": self.balance_usd,
            "creditsUsd": self.credits_usd,
            "billingSource": self.billing_source,
            "estimated": self.estimated,
            "localBudgetUsd": self.local_budget_usd,
            "localBudgetRemainingUsd": self.local_budget_remaining_usd,
            "localBudgetLabel": self.local_budget_label,
        }


@dataclass
class ProviderUsageSnapshot:
    provider_key: str
    display_name: str
    data_source: str
    read_only: bool = True
    supported_versions: str = "detected"
    version: str | None = None
    measurement_kind: str = "unavailable"  # session_consumption | account_quota | monetary_billing | process_only | unavailable
    freshness_status: str = "fresh"  # fresh | stale | unavailable | error
    fetched_at: str = field(default_factory=utc_now_iso)
    limitation: str | None = None
    error_detail: str | None = None
    session_consumption: SessionConsumption = field(default_factory=SessionConsumption)
    context_window: ContextWindowState = field(default_factory=ContextWindowState)
    account_quota: AccountQuotaInfo = field(default_factory=AccountQuotaInfo)
    monetary_billing: MonetaryBillingInfo = field(default_factory=MonetaryBillingInfo)
    extra: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "providerKey": self.provider_key,
            "displayName": self.display_name,
            "dataSource": self.data_source,
            "readOnly": self.read_only,
            "supportedVersions": self.supported_versions,
            "version": self.version,
            "measurementKind": self.measurement_kind,
            "freshnessStatus": self.freshness_status,
            "fetchedAt": self.fetched_at,
            "limitation": self.limitation,
            "errorDetail": self.error_detail,
            "sessionConsumption": self.session_consumption.to_dict(),
            "contextWindow": self.context_window.to_dict(),
            "accountQuota": self.account_quota.to_dict(),
            "monetaryBilling": self.monetary_billing.to_dict(),
            "extra": self.extra,
        }


CommandRunnerFn = Callable[[list[str], float], Awaitable[tuple[int, str, str]]]


async def default_readonly_cli_runner(argv: list[str], timeout_s: float = DEFAULT_CLI_PROBE_TIMEOUT_S) -> tuple[int, str, str]:
    """Run strictly read-only CLI telemetry commands with bounded timeout (no shell wrapper)."""
    exe = shutil.which(argv[0])
    if not exe:
        return 127, "", f"{argv[0]} not found on PATH"
    proc = await asyncio.create_subprocess_exec(
        exe,
        *argv[1:],
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        out_b, err_b = await asyncio.wait_for(proc.communicate(), timeout=timeout_s)
    except asyncio.TimeoutError:
        try:
            proc.kill()
        except Exception:
            pass
        await proc.wait()
        return 124, "", f"Command timed out after {timeout_s:.1f}s"
    return (
        int(proc.returncode or 0),
        (out_b or b"").decode("utf-8", errors="replace").strip(),
        (err_b or b"").decode("utf-8", errors="replace").strip(),
    )


class UsageProvider(Protocol):
    provider_key: str

    async def collect(self) -> ProviderUsageSnapshot: ...


class AntigravityUsageProvider:
    """Antigravity (`agy`) quota collector via documented `agy usage --json` command."""

    provider_key = "agy"

    def __init__(self, runner: CommandRunnerFn = default_readonly_cli_runner) -> None:
        self._runner = runner

    async def collect(self) -> ProviderUsageSnapshot:
        rc_v, out_v, err_v = await self._runner(["agy", "--version"], DEFAULT_CLI_PROBE_TIMEOUT_S)
        if rc_v == 127:
            return ProviderUsageSnapshot(
                provider_key="agy",
                display_name="Antigravity CLI",
                data_source="agy usage --json",
                freshness_status="unavailable",
                measurement_kind="unavailable",
                limitation="agy executable not installed on PATH",
                account_quota=AccountQuotaInfo(available=False, remaining_label="Unknown", limitation="Not installed"),
            )
        version = out_v.splitlines()[0].strip() if rc_v == 0 and out_v else None
        rc, out, err = await self._runner(["agy", "usage", "--json"], DEFAULT_CLI_PROBE_TIMEOUT_S)
        if rc != 0:
            msg = err or out or f"agy usage exited {rc}"
            return ProviderUsageSnapshot(
                provider_key="agy",
                display_name="Antigravity CLI",
                data_source="agy usage --json",
                supported_versions=">=1.5",
                version=version,
                measurement_kind="account_quota",
                freshness_status="unavailable",
                limitation="Official quota requires supported interactive auth (not API-key mode)",
                error_detail=msg[:300],
                account_quota=AccountQuotaInfo(available=False, remaining_label="Unknown", limitation=msg[:240]),
            )

        try:
            payload = json.loads(out)
        except Exception as exc:
            return ProviderUsageSnapshot(
                provider_key="agy",
                display_name="Antigravity CLI",
                data_source="agy usage --json",
                version=version,
                measurement_kind="account_quota",
                freshness_status="error",
                error_detail=f"Malformed agy usage JSON: {exc}",
                account_quota=AccountQuotaInfo(available=False, remaining_label="Unknown"),
            )

        groups = ((payload.get("command") or {}).get("data") or {}).get("groups") or []
        buckets: list[dict[str, Any]] = []
        min_frac: float | None = None
        soonest_reset: str | None = None
        first_group: str | None = None
        first_window: str | None = None

        for grp in groups:
            if not isinstance(grp, dict):
                continue
            gname = str(grp.get("name") or "")
            for b in grp.get("buckets") or []:
                if not isinstance(b, dict):
                    continue
                frac = b.get("remaining_fraction")
                frac_f = float(frac) if isinstance(frac, (int, float)) else None
                reset_t = b.get("reset_time")
                win = b.get("window")
                buckets.append(
                    {
                        "group": gname,
                        "id": b.get("id"),
                        "name": b.get("name") or b.get("id"),
                        "window": win,
                        "remainingFraction": frac_f,
                        "resetTime": reset_t,
                    }
                )
                if frac_f is not None and (min_frac is None or frac_f < min_frac):
                    min_frac = frac_f
                    first_group = gname
                    first_window = str(win) if win else None
                    soonest_reset = str(reset_t) if reset_t else None

        label = f"{round(min_frac * 100):.0f}% remaining" if min_frac is not None else "Unknown"
        return ProviderUsageSnapshot(
            provider_key="agy",
            display_name="Antigravity CLI",
            data_source="agy usage --json",
            supported_versions=">=1.5",
            version=version,
            measurement_kind="account_quota",
            freshness_status="fresh",
            limitation="Session token consumption not exposed by `agy usage`; only official plan quota is reported.",
            account_quota=AccountQuotaInfo(
                available=min_frac is not None,
                remaining_label=label,
                remaining_fraction=min_frac,
                reset_at=soonest_reset,
                limit_window=first_window,
                model_group=first_group,
                buckets=buckets,
            ),
        )


class OpenCodeUsageProvider:
    """OpenCode CLI telemetry via documented `opencode session list --format json` & stats output."""

    provider_key = "opencode"

    def __init__(self, runner: CommandRunnerFn = default_readonly_cli_runner) -> None:
        self._runner = runner

    async def collect(self) -> ProviderUsageSnapshot:
        rc_v, out_v, _ = await self._runner(["opencode", "--version"], DEFAULT_CLI_PROBE_TIMEOUT_S)
        if rc_v == 127:
            return ProviderUsageSnapshot(
                provider_key="opencode",
                display_name="OpenCode CLI",
                data_source="opencode session list --format json",
                freshness_status="unavailable",
                measurement_kind="unavailable",
                limitation="opencode executable not installed on PATH",
                account_quota=AccountQuotaInfo(available=False, remaining_label="Unknown"),
            )
        version = out_v.splitlines()[0].strip() if rc_v == 0 and out_v else None

        rc_s, out_s, err_s = await self._runner(
            ["opencode", "session", "list", "--format", "json", "-n", "10"], DEFAULT_CLI_PROBE_TIMEOUT_S
        )
        sessions: list[dict[str, Any]] = []
        if rc_s == 0 and out_s:
            try:
                loaded = json.loads(out_s)
                if isinstance(loaded, list):
                    sessions = [x for x in loaded if isinstance(x, dict)]
            except Exception:
                pass

        latest = sessions[0] if sessions else {}
        inp = out = reas = cache_r = cache_w = tot = None
        cost = None
        model = latest.get("model")
        sid = latest.get("id")
        # OpenCode >=1.19 `session list` exposes session list metadata; token/cost numbers only when reported
        usage_obj = latest.get("usage") if isinstance(latest.get("usage"), dict) else {}
        if usage_obj:
            inp = usage_obj.get("input") or usage_obj.get("inputTokens")
            out = usage_obj.get("output") or usage_obj.get("outputTokens")
            reas = usage_obj.get("reasoning") or usage_obj.get("reasoningTokens")
            cache_r = usage_obj.get("cacheRead") or usage_obj.get("cachedTokens")
            cache_w = usage_obj.get("cacheWrite")
            if isinstance(inp, (int, float)) or isinstance(out, (int, float)):
                tot = int(inp or 0) + int(out or 0) + int(reas or 0)
        if isinstance(latest.get("cost"), (int, float)):
            cost = float(latest["cost"])

        return ProviderUsageSnapshot(
            provider_key="opencode",
            display_name="OpenCode CLI",
            data_source="opencode session list --format json",
            supported_versions=">=1.19",
            version=version,
            measurement_kind="session_consumption",
            freshness_status="fresh" if rc_s == 0 else "error",
            error_detail=(err_s[:240] if rc_s != 0 else None),
            limitation=(
                "OpenCode exposes session history/stats, not remaining subscription quota (`accountQuota` is Unknown)."
            ),
            session_consumption=SessionConsumption(
                input_tokens=int(inp) if isinstance(inp, (int, float)) else None,
                output_tokens=int(out) if isinstance(out, (int, float)) else None,
                reasoning_tokens=int(reas) if isinstance(reas, (int, float)) else None,
                cached_tokens=int(cache_r) if isinstance(cache_r, (int, float)) else None,
                cache_write_tokens=int(cache_w) if isinstance(cache_w, (int, float)) else None,
                total_tokens=tot,
                model=str(model) if model else None,
                session_id=str(sid) if sid else None,
                cost_usd=cost,
                cost_source="provider_reported" if cost is not None else "unknown",
            ),
            account_quota=AccountQuotaInfo(
                available=False,
                remaining_label="Unknown",
                limitation="OpenCode CLI does not provide a machine-readable remaining subscription quota API",
            ),
            extra={"recentSessionCount": len(sessions)},
        )


class ClaudeCodeUsageProvider:
    """Claude Code CLI probe (never scrapes auth credentials; reports Unknown without API billing source)."""

    provider_key = "claude"

    def __init__(self, runner: CommandRunnerFn = default_readonly_cli_runner) -> None:
        self._runner = runner

    async def collect(self) -> ProviderUsageSnapshot:
        rc, out, _ = await self._runner(["claude", "--version"], DEFAULT_CLI_PROBE_TIMEOUT_S)
        if rc == 127:
            return ProviderUsageSnapshot(
                provider_key="claude",
                display_name="Claude Code CLI",
                data_source="claude --version",
                freshness_status="unavailable",
                measurement_kind="unavailable",
                limitation="claude executable not installed on PATH",
                account_quota=AccountQuotaInfo(available=False, remaining_label="Unknown"),
            )
        ver = out.splitlines()[0].strip() if rc == 0 and out else None
        return ProviderUsageSnapshot(
            provider_key="claude",
            display_name="Claude Code CLI",
            data_source="claude --version (read-only)",
            version=ver,
            measurement_kind="unavailable",
            freshness_status="unavailable",
            limitation=(
                "Claude Code tracks session API cost interactively via `/cost`; "
                "non-interactive CLI subscription quota is not exposed read-only (no credential scraping)."
            ),
            account_quota=AccountQuotaInfo(
                available=False,
                remaining_label="Unknown",
                limitation="Requires interactive `/cost` or explicit API billing configuration",
            ),
        )


class CodexUsageProvider:
    """Codex CLI probe (distinguishes app-server/session telemetry from unexposed credentials)."""

    provider_key = "codex"

    def __init__(self, runner: CommandRunnerFn = default_readonly_cli_runner) -> None:
        self._runner = runner

    async def collect(self) -> ProviderUsageSnapshot:
        rc, out, _ = await self._runner(["codex", "--version"], DEFAULT_CLI_PROBE_TIMEOUT_S)
        if rc == 127:
            return ProviderUsageSnapshot(
                provider_key="codex",
                display_name="Codex CLI",
                data_source="codex --version",
                freshness_status="unavailable",
                measurement_kind="unavailable",
                limitation="codex executable not installed on PATH",
                account_quota=AccountQuotaInfo(available=False, remaining_label="Unknown"),
            )
        ver = out.splitlines()[0].strip() if rc == 0 and out else None
        return ProviderUsageSnapshot(
            provider_key="codex",
            display_name="Codex CLI",
            data_source="codex --version (read-only)",
            version=ver,
            measurement_kind="unavailable",
            freshness_status="unavailable",
            limitation=(
                "Standalone non-interactive Codex CLI does not emit global quota without active `codex app-server` stream; quota reported Unknown."
            ),
            account_quota=AccountQuotaInfo(
                available=False,
                remaining_label="Unknown",
                limitation="Not queried interactively to avoid disrupting user sessions or reading private auth files",
            ),
        )


class GeminiCliUsageProvider:
    """Gemini CLI probe (`/stats model` is interactive TUI; reports Unknown when structured source unavailable)."""

    provider_key = "gemini_cli"

    def __init__(self, runner: CommandRunnerFn = default_readonly_cli_runner) -> None:
        self._runner = runner

    async def collect(self) -> ProviderUsageSnapshot:
        rc, out, _ = await self._runner(["gemini", "--version"], DEFAULT_CLI_PROBE_TIMEOUT_S)
        if rc == 127:
            return ProviderUsageSnapshot(
                provider_key="gemini_cli",
                display_name="Gemini CLI",
                data_source="gemini --version",
                freshness_status="unavailable",
                measurement_kind="unavailable",
                limitation="gemini executable not installed on PATH",
                account_quota=AccountQuotaInfo(available=False, remaining_label="Unknown"),
            )
        ver = out.splitlines()[0].strip() if rc == 0 and out else None
        return ProviderUsageSnapshot(
            provider_key="gemini_cli",
            display_name="Gemini CLI",
            data_source="gemini --version (read-only)",
            version=ver,
            measurement_kind="unavailable",
            freshness_status="unavailable",
            limitation="Gemini CLI exposes `/stats model` only interactively; headless read-only quota API unavailable.",
            account_quota=AccountQuotaInfo(available=False, remaining_label="Unknown"),
        )


class UsageTelemetryService:
    """Central cached, rate-limited usage & quota aggregator for CLIs, Gateway & terminal trees."""

    def __init__(
        self,
        *,
        supervisor: SupervisorClientProtocol,
        providers: list[UsageProvider] | None = None,
        cooldown_s: float = DEFAULT_REFRESH_COOLDOWN_S,
    ) -> None:
        self._sup = supervisor
        self._providers: list[UsageProvider] = providers or [
            AntigravityUsageProvider(),
            OpenCodeUsageProvider(),
            ClaudeCodeUsageProvider(),
            CodexUsageProvider(),
            GeminiCliUsageProvider(),
        ]
        self._cooldown_s = max(5.0, float(cooldown_s))
        self._cache: dict[str, ProviderUsageSnapshot] = {}
        self._last_refresh_mono: float = 0.0
        self._lock = asyncio.Lock()

    async def refresh_all(self, *, force: bool = False) -> dict[str, Any]:
        """Lazy rate-limited read-only refresh across registered CLI usage providers."""
        async with self._lock:
            now_mono = time.monotonic()
            if not force and self._cache and (now_mono - self._last_refresh_mono) < self._cooldown_s:
                return {
                    "cached": True,
                    "refreshedAt": utc_now_iso(),
                    "providers": {k: v.to_dict() for k, v in self._cache.items()},
                }

            tasks = [prov.collect() for prov in self._providers]
            results = await asyncio.gather(*tasks, return_exceptions=True)
            for prov, res in zip(self._providers, results):
                if isinstance(res, Exception):
                    snap = ProviderUsageSnapshot(
                        provider_key=prov.provider_key,
                        display_name=prov.provider_key,
                        data_source="probe",
                        freshness_status="error",
                        error_detail=str(res)[:240],
                    )
                else:
                    snap = res
                self._cache[snap.provider_key] = snap
                try:
                    await self._sup.db_upsert_cli_quota_snapshot(
                        {
                            "providerKey": snap.provider_key,
                            "measurementKind": snap.measurement_kind,
                            "payloadJson": json.dumps(snap.to_dict(), ensure_ascii=False),
                            "freshnessStatus": snap.freshness_status,
                            "errorDetail": snap.error_detail,
                            "fetchedAt": snap.fetched_at,
                            "expiresAt": None,
                        }
                    )
                except Exception:
                    pass

            self._last_refresh_mono = time.monotonic()
            return {
                "cached": False,
                "refreshedAt": utc_now_iso(),
                "providers": {k: v.to_dict() for k, v in self._cache.items()},
            }

    async def get_summary(self, *, local_budget_usd: float | None = None) -> dict[str, Any]:
        """Return clean multi-source summary separating Gateway consumption, CLI quotas & OS sessions."""
        ledger: list[dict[str, Any]] = []
        try:
            ledger = await self._sup.db_list_usage_ledger(limit=300)
        except Exception:
            ledger = []

        process_trees: list[dict[str, Any]] = []
        try:
            process_trees = await self._sup.list_process_trees()
        except Exception:
            process_trees = []

        # Hydrate persisted quota snapshots if memory cache is cold (without launching subprocesses on read!)
        if not self._cache:
            try:
                saved = await self._sup.db_list_cli_quota_snapshots()
                for row in saved:
                    key = str(row.get("providerKey") or "")
                    payload_raw = row.get("payloadJson")
                    if key and isinstance(payload_raw, str):
                        try:
                            obj = json.loads(payload_raw)
                            self._cache[key] = ProviderUsageSnapshot(
                                provider_key=key,
                                display_name=str(obj.get("displayName") or key),
                                data_source=str(obj.get("dataSource") or "cached"),
                                version=obj.get("version"),
                                measurement_kind=str(obj.get("measurementKind") or "unavailable"),
                                freshness_status="stale",
                                fetched_at=str(obj.get("fetchedAt") or row.get("fetchedAt") or utc_now_iso()),
                                limitation=obj.get("limitation"),
                                error_detail=obj.get("errorDetail"),
                            )
                        except Exception:
                            pass
            except Exception:
                pass

        # Aggregate gateway & voice & subagent consumption strictly from genuine ledger records
        totals = {
            "inputTokens": 0,
            "outputTokens": 0,
            "reasoningTokens": 0,
            "cachedTokens": 0,
            "cacheWriteTokens": 0,
            "totalTokens": 0,
            "spendUsd": 0.0,
            "reportedSpendUsd": 0.0,
            "estimatedSpendUsd": 0.0,
            "bySourceKind": {},
            "byProvider": {},
        }
        has_any_tokens = False
        has_any_cost = False
        for entry in ledger:
            inp = int(entry.get("inputTokens") or 0)
            out = int(entry.get("outputTokens") or 0)
            reas = int(entry.get("reasoningTokens") or 0)
            cached = int(entry.get("cachedTokens") or 0)
            cw = int(entry.get("cacheWriteTokens") or 0)
            tot = int(entry.get("totalTokens") or (inp + out + reas))
            if any(entry.get(f) is not None for f in ("inputTokens", "outputTokens", "totalTokens")):
                has_any_tokens = True
            totals["inputTokens"] += inp
            totals["outputTokens"] += out
            totals["reasoningTokens"] += reas
            totals["cachedTokens"] += cached
            totals["cacheWriteTokens"] += cw
            totals["totalTokens"] += tot

            cost = entry.get("costUsd")
            if isinstance(cost, (int, float)):
                has_any_cost = True
                totals["spendUsd"] = round(totals["spendUsd"] + float(cost), 6)
                if entry.get("estimated"):
                    totals["estimatedSpendUsd"] = round(totals["estimatedSpendUsd"] + float(cost), 6)
                else:
                    totals["reportedSpendUsd"] = round(totals["reportedSpendUsd"] + float(cost), 6)

            sk = str(entry.get("sourceKind") or "unknown")
            by_sk = totals["bySourceKind"].setdefault(sk, {"count": 0, "totalTokens": 0, "spendUsd": 0.0})
            by_sk["count"] += 1
            by_sk["totalTokens"] += tot
            if isinstance(cost, (int, float)):
                by_sk["spendUsd"] = round(by_sk["spendUsd"] + float(cost), 6)

            pid = str(entry.get("providerId") or "unknown")
            by_p = totals["byProvider"].setdefault(pid, {"count": 0, "totalTokens": 0, "spendUsd": 0.0})
            by_p["count"] += 1
            by_p["totalTokens"] += tot
            if isinstance(cost, (int, float)):
                by_p["spendUsd"] = round(by_p["spendUsd"] + float(cost), 6)

        local_remaining = (
            round(max(0.0, float(local_budget_usd) - totals["spendUsd"]), 6)
            if isinstance(local_budget_usd, (int, float)) and local_budget_usd > 0
            else None
        )

        # Annotate active terminal sessions with honest generic fallback if CLI telemetry unknown
        terminal_sessions = []
        for tree in process_trees:
            detected_cli = tree.get("detectedCli")
            cache_key = "gemini_cli" if detected_cli == "gemini" else str(detected_cli or "")
            matched_snap = self._cache.get(cache_key) if detected_cli else None
            raw_mode = str(tree.get("executionModeLabel") or tree.get("executionMode") or "")
            is_user_term = raw_mode in ("user_terminal", "user_shell_unmanaged_cli") or tree.get("adapterId") == "shell"
            terminal_sessions.append(
                {
                    "sessionId": tree.get("sessionId"),
                    "adapterId": tree.get("adapterId"),
                    "executionMode": "user_terminal" if is_user_term else "managed_session",
                    "executionModeLabel": (
                        "User Terminal (Mode A)"
                        if is_user_term
                        else "Managed Subagent / Session (Mode B)"
                    ),
                    "detectedCli": detected_cli,
                    "rootPid": tree.get("rootPid"),
                    "totalRssBytes": tree.get("totalRssBytes"),
                    "state": tree.get("state"),
                    "tokenUsage": (
                        matched_snap.session_consumption.to_dict()
                        if matched_snap and matched_snap.session_consumption.total_tokens is not None
                        else {"status": "Unknown"}
                    ),
                    "accountQuota": (
                        matched_snap.account_quota.to_dict()
                        if matched_snap
                        else {"available": False, "remainingLabel": "Unknown"}
                    ),
                }
            )

        return {
            "generatedAt": utc_now_iso(),
            "gatewayUsage": {
                "hasReportedTokens": has_any_tokens,
                "hasReportedCost": has_any_cost,
                "inputTokens": totals["inputTokens"] if has_any_tokens else None,
                "outputTokens": totals["outputTokens"] if has_any_tokens else None,
                "reasoningTokens": totals["reasoningTokens"] if has_any_tokens else None,
                "cachedTokens": totals["cachedTokens"] if has_any_tokens else None,
                "cacheWriteTokens": totals["cacheWriteTokens"] if has_any_tokens else None,
                "totalTokens": totals["totalTokens"] if has_any_tokens else None,
                "spendUsd": totals["spendUsd"] if has_any_cost else None,
                "reportedSpendUsd": totals["reportedSpendUsd"] if has_any_cost else None,
                "estimatedSpendUsd": totals["estimatedSpendUsd"] if has_any_cost else None,
                "accountCreditsRemaining": "Unknown",
                "bySourceKind": totals["bySourceKind"],
                "byProvider": totals["byProvider"],
                "entryCount": len(ledger),
            },
            "localBudget": {
                "configuredUsd": float(local_budget_usd) if local_budget_usd else None,
                "spentUsd": totals["spendUsd"],
                "remainingUsd": local_remaining,
                "label": "AtelierOS local budget (not an official provider quota)",
            },
            "cliProviders": {k: v.to_dict() for k, v in self._cache.items()},
            "activeTerminals": terminal_sessions,
        }
