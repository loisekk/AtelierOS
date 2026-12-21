"""AtelierOS Phase 8 Automation Engine.

Supports manual, interval, cron (+ explicit IANA timezone via stdlib zoneinfo),
internal execution events, task completion, integration events, and HMAC-signed
replay-protected webhooks. Every automation executes through canonical `tasks`
and the existing CEO / Orchestrator / SubagentManager pipeline.

Scope note: Scheduled and event-triggered automations evaluate ONLY while the
AtelierOS runtime is running (in-app scheduler, `in_app_while_running`). Never
pretends an OS-level background daemon is active when AtelierOS is closed.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone, tzinfo
import hashlib
import hmac
import json
from typing import Any
import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def _resolve_timezone(timezone_name: str) -> tzinfo:
    tz_clean = timezone_name.strip() or "UTC"
    if tz_clean.upper() == "UTC":
        return timezone.utc
    try:
        return ZoneInfo(tz_clean)
    except ZoneInfoNotFoundError:
        try:
            import pytz

            return pytz.timezone(tz_clean)
        except Exception as exc:
            raise AutomationError(f"Unknown IANA timezone '{tz_clean}'") from exc


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def parse_utc_iso(raw: str) -> datetime:
    cleaned = raw.strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    dt = datetime.fromisoformat(cleaned)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def format_utc_iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


class AutomationError(RuntimeError):
    def __init__(self, message: str, *, code: str = "automation_error", status_code: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.status_code = status_code


_MONTH_ALIASES = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}
_DOW_ALIASES = {
    "sun": 0, "mon": 1, "tue": 2, "wed": 3, "thu": 4, "fri": 5, "sat": 6,
}


def _parse_cron_field(
    expr: str, min_val: int, max_val: int, *, aliases: dict[str, int] | None = None, wrap_7_to_0: bool = False
) -> set[int]:
    token = expr.strip().lower()
    if not token:
        raise AutomationError("Empty cron field")
    allowed: set[int] = set()
    for part in token.split(","):
        part = part.strip()
        if not part:
            raise AutomationError(f"Empty list segment in cron field '{expr}'")
        step = 1
        if "/" in part:
            base, step_str = part.split("/", 1)
            if not step_str.isdigit() or int(step_str) <= 0:
                raise AutomationError(f"Invalid cron step '{part}'")
            step = int(step_str)
        else:
            base = part

        def _val(raw_tok: str) -> int:
            t = raw_tok.strip().lower()
            if aliases and t in aliases:
                v = aliases[t]
            else:
                if not t.lstrip("-").isdigit():
                    raise AutomationError(f"Invalid cron token '{raw_tok}' in '{expr}'")
                v = int(t)
            if wrap_7_to_0 and v == 7:
                v = 0
            if v < min_val or v > max_val:
                raise AutomationError(
                    f"Cron value {v} out of range [{min_val}..{max_val}] in '{expr}'"
                )
            return v

        if base == "*":
            start, end = min_val, max_val
        elif "-" in base:
            lo_s, hi_s = base.split("-", 1)
            start = _val(lo_s)
            end = _val(hi_s)
            if end < start:
                raise AutomationError(f"Inverted cron range '{part}'")
        else:
            single = _val(base)
            allowed.add(single)
            continue

        for candidate in range(start, end + 1, step):
            allowed.add(0 if (wrap_7_to_0 and candidate == 7) else candidate)
    if not allowed:
        raise AutomationError(f"Cron field '{expr}' produced empty match set")
    return allowed


def validate_cron_expression(cron_expr: str, timezone_name: str = "UTC") -> tuple[str, str]:
    fields = cron_expr.strip().split()
    if len(fields) != 5:
        raise AutomationError(
            "Cron expression must have exactly 5 fields: 'minute hour day month weekday'"
        )
    _parse_cron_field(fields[0], 0, 59)
    _parse_cron_field(fields[1], 0, 23)
    _parse_cron_field(fields[2], 1, 31)
    _parse_cron_field(fields[3], 1, 12, aliases=_MONTH_ALIASES)
    _parse_cron_field(fields[4], 0, 7, aliases=_DOW_ALIASES, wrap_7_to_0=True)
    tz_clean = timezone_name.strip() or "UTC"
    _resolve_timezone(tz_clean)
    return " ".join(fields), tz_clean


def compute_next_cron_run(
    cron_expr: str, timezone_name: str = "UTC", *, after_utc: datetime | None = None
) -> str:
    clean_expr, tz_clean = validate_cron_expression(cron_expr, timezone_name)
    f_min, f_hour, f_dom, f_mon, f_dow = clean_expr.split()
    mins = _parse_cron_field(f_min, 0, 59)
    hours = _parse_cron_field(f_hour, 0, 23)
    doms = _parse_cron_field(f_dom, 1, 31)
    months = _parse_cron_field(f_mon, 1, 12, aliases=_MONTH_ALIASES)
    dows = _parse_cron_field(f_dow, 0, 7, aliases=_DOW_ALIASES, wrap_7_to_0=True)
    dom_wild = f_dom == "*"
    dow_wild = f_dow == "*"

    tz = _resolve_timezone(tz_clean)
    utc_cursor = (after_utc or datetime.now(timezone.utc)).astimezone(timezone.utc).replace(
        second=0, microsecond=0
    ) + timedelta(minutes=1)
    limit = utc_cursor + timedelta(days=366 * 2)

    while utc_cursor <= limit:
        local_dt = utc_cursor.astimezone(tz)
        if local_dt.month not in months:
            step = timedelta(days=1) - timedelta(hours=local_dt.hour, minutes=local_dt.minute)
            utc_cursor += step if step > timedelta(0) else timedelta(minutes=1)
            continue
        py_dow = (local_dt.weekday() + 1) % 7  # Python Mon=0..Sun=6 -> Cron Sun=0..Sat=6
        dom_ok = local_dt.day in doms
        dow_ok = py_dow in dows
        if not dom_wild and not dow_wild:
            day_match = dom_ok or dow_ok
        elif dom_wild and dow_wild:
            day_match = True
        elif dom_wild:
            day_match = dow_ok
        else:
            day_match = dom_ok

        if not day_match:
            step = timedelta(days=1) - timedelta(hours=local_dt.hour, minutes=local_dt.minute)
            utc_cursor += step if step > timedelta(0) else timedelta(minutes=1)
            continue
        if local_dt.hour not in hours:
            step = timedelta(hours=1) - timedelta(minutes=local_dt.minute)
            utc_cursor += step if step > timedelta(0) else timedelta(minutes=1)
            continue
        if local_dt.minute not in mins:
            utc_cursor += timedelta(minutes=1)
            continue
        return format_utc_iso(utc_cursor)

    raise AutomationError(f"No matching run found within 2 years for cron '{clean_expr}'")


def sign_webhook_payload(
    secret: str, raw_body: bytes | str, timestamp: str | int, nonce: str
) -> str:
    """Compute canonical `sha256=<hex>` signature for AtelierOS incoming webhooks."""
    body_bytes = raw_body.encode("utf-8") if isinstance(raw_body, str) else raw_body
    prefix = f"{str(timestamp).strip()}.{nonce.strip()}.".encode("utf-8")
    digest = hmac.new(secret.encode("utf-8"), prefix + body_bytes, hashlib.sha256).hexdigest()
    return f"sha256={digest}"


def _render_prompt_template(
    template: str, *, automation: dict[str, Any], trigger_source: str, payload: dict[str, Any]
) -> str:
    payload_str = json.dumps(payload, ensure_ascii=False)[:4000]
    rendered = str(template)
    replacements = {
        "{{automation.id}}": str(automation.get("id") or ""),
        "{{automation.name}}": str(automation.get("name") or ""),
        "{{trigger.source}}": trigger_source,
        "{{trigger.payload}}": payload_str,
        "{{now}}": utc_now_iso(),
    }
    for k, v in replacements.items():
        rendered = rendered.replace(k, v)
    return rendered


class AutomationEngine:
    """Runs canonical automation triggers through TaskManager + CEO / SubagentManager."""

    def __init__(
        self,
        sup_client: Any,
        *,
        ceo_provider: Callable[[], Any] | None = None,
        orchestrator_provider: Callable[[], Any] | None = None,
    ) -> None:
        self._sup = sup_client
        self._ceo_provider = ceo_provider
        self._orchestrator_provider = orchestrator_provider
        self._active_run_tasks: dict[str, asyncio.Task[Any]] = {}
        self._scheduler_task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()

    def _compute_initial_next_run(
        self, trigger_type: str, trigger_cfg: dict[str, Any], *, now_dt: datetime | None = None
    ) -> str | None:
        ref = now_dt or datetime.now(timezone.utc)
        if trigger_type == "interval":
            interval_s = int(trigger_cfg.get("intervalSeconds") or 300)
            if interval_s < 10:
                raise AutomationError("Interval automation requires intervalSeconds >= 10")
            return format_utc_iso(ref + timedelta(seconds=interval_s))
        if trigger_type == "cron":
            cron_expr = str(trigger_cfg.get("cronExpr") or "").strip()
            tz = str(trigger_cfg.get("timezone") or "UTC").strip() or "UTC"
            return compute_next_cron_run(cron_expr, tz, after_utc=ref)
        return None

    async def upsert_automation(self, payload: dict[str, Any]) -> dict[str, Any]:
        auto_id = str(payload.get("id") or f"auto-{uuid.uuid4().hex[:10]}").strip()
        trigger_type = str(payload.get("triggerType") or "manual").strip()
        trigger_cfg = payload.get("triggerConfig")
        if trigger_cfg is None and isinstance(payload.get("triggerConfigJson"), str):
            trigger_cfg = json.loads(payload["triggerConfigJson"] or "{}")
        trigger_cfg = dict(trigger_cfg or {})

        next_run_at = payload.get("nextRunAt")
        if bool(payload.get("enabled", True)) and trigger_type in ("interval", "cron"):
            next_run_at = self._compute_initial_next_run(trigger_type, trigger_cfg)

        saved = await self._sup.db_upsert_automation(
            {
                "id": auto_id,
                "name": str(payload.get("name") or "").strip(),
                "description": str(payload.get("description") or "").strip(),
                "enabled": bool(payload.get("enabled", True)),
                "workspaceRoot": str(payload.get("workspaceRoot") or ".").strip(),
                "triggerType": trigger_type,
                "triggerConfigJson": json.dumps(trigger_cfg, ensure_ascii=False),
                "executionTarget": str(payload.get("executionTarget") or "ceo"),
                "targetAgentId": payload.get("targetAgentId"),
                "promptTemplate": str(payload.get("promptTemplate") or "").strip(),
                "requiresApproval": bool(payload.get("requiresApproval", False)),
                "maxRetries": int(payload.get("maxRetries", 1)),
                "retryBackoffS": int(payload.get("retryBackoffS", 30)),
                "cooldownS": int(payload.get("cooldownS", 0)),
                "nextRunAt": next_run_at,
                "lastError": payload.get("lastError"),
            }
        )

        webhook_meta: dict[str, Any] = {}
        if trigger_type == "webhook":
            explicit_secret = payload.get("webhookSecret")
            if isinstance(explicit_secret, str) and explicit_secret.strip():
                st = await self._sup.set_webhook_secret(auto_id, explicit_secret.strip())
                webhook_meta = {"webhookSecretConfigured": True, "vaultHint": st.get("maskedHint")}
            else:
                cur_st = await self._sup.get_webhook_secret(auto_id, status_only=True)
                if not cur_st.get("present"):
                    st = await self._sup.set_webhook_secret(auto_id, generate=True)
                    webhook_meta = {"webhookSecretConfigured": True, "vaultHint": st.get("maskedHint")}

        return {**saved, **webhook_meta, "executionScope": "in_app_while_running"}

    async def list_automations(self, *, include_runs_limit: int = 25) -> dict[str, Any]:
        automations = await self._sup.db_list_automations()
        runs = await self._sup.db_list_automation_runs(limit=include_runs_limit)
        return {
            "automations": automations,
            "runs": runs,
            "schedulerMode": "in_app_while_running",
            "schedulerActive": self._scheduler_task is not None and not self._scheduler_task.done(),
        }

    async def delete_automation(self, automation_id: str) -> dict[str, Any]:
        deleted = await self._sup.db_delete_automation(automation_id)
        return {"ok": True, "deleted": deleted, "automationId": automation_id}

    async def trigger_automation(
        self,
        automation_id: str,
        *,
        trigger_source: str = "manual",
        trigger_payload: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
        approved_approval_id: str | None = None,
        force: bool = False,
        wait_for_completion: bool = True,
    ) -> dict[str, Any]:
        auto = await self._sup.db_get_automation(automation_id)
        if auto is None:
            raise AutomationError(f"Unknown automation '{automation_id}'", code="not_found", status_code=404)
        if not auto.get("enabled") and not force:
            raise AutomationError(
                f"Automation '{automation_id}' is disabled", code="disabled", status_code=409
            )

        cooldown_s = int(auto.get("cooldownS") or 0)
        if cooldown_s > 0 and not force and auto.get("lastRunAt"):
            elapsed = (datetime.now(timezone.utc) - parse_utc_iso(str(auto["lastRunAt"]))).total_seconds()
            if elapsed < cooldown_s:
                raise AutomationError(
                    f"Automation '{automation_id}' is in cooldown ({int(cooldown_s - elapsed)}s remaining)",
                    code="cooldown_active",
                    status_code=429,
                )

        run_id = f"arun-{uuid.uuid4().hex[:12]}"
        idem_key = (idempotency_key or f"{automation_id}:{run_id}").strip()
        payload_dict = dict(trigger_payload or {})
        trigger_cfg = json.loads(auto.get("triggerConfigJson") or "{}")
        next_run_at = (
            self._compute_initial_next_run(str(auto["triggerType"]), trigger_cfg)
            if bool(auto.get("enabled")) and auto["triggerType"] in ("interval", "cron")
            else auto.get("nextRunAt")
        )

        # Check idempotency before creating an orphan task.
        existing_runs = await self._sup.db_list_automation_runs(automation_id=automation_id, limit=100)
        for existing in existing_runs:
            if existing.get("idempotencyKey") == idem_key:
                return {"ok": True, "run": existing, "deduplicated": True, "taskId": existing.get("taskId")}

        rendered_prompt = _render_prompt_template(
            str(auto["promptTemplate"]),
            automation=auto,
            trigger_source=trigger_source,
            payload=payload_dict,
        )

        ws_raw = str(auto.get("workspaceRoot") or ".").strip() or "."
        canon_ws = str((await self._sup.canonicalize_workspace(ws_raw))["workspaceRoot"])
        task_id = f"task-auto-{uuid.uuid4().hex[:10]}"
        now_iso = utc_now_iso()
        target_agent = auto.get("targetAgentId") or (
            "agent-ceo-root" if auto.get("executionTarget") in ("ceo", "delegation") else None
        )

        # Every automation run materializes as a canonical task on the single task table.
        await self._sup.db_upsert_task(
            {
                "id": task_id,
                "title": f"[Auto] {auto['name']}",
                "description": rendered_prompt,
                "status": "blocked" if (auto.get("requiresApproval") and not approved_approval_id) else "queued",
                "priority": "medium",
                "ownerAgentId": target_agent,
                "projectWorkspace": canon_ws,
                "acceptanceCriteria": f"Automation '{auto['id']}' triggered via {trigger_source}",
                "dependenciesJson": "[]",
                "artifactsJson": "[]",
                "resultSummary": None,
                "verificationJson": json.dumps(
                    {"automationId": auto["id"], "triggerSource": trigger_source, "runId": run_id}
                ),
                "executionMode": "langgraph",
                "checkpointThreadId": task_id,
                "latestRunId": run_id,
                "approvalState": "pending" if (auto.get("requiresApproval") and not approved_approval_id) else "not_required",
                "errorSummary": None,
                "createdAt": now_iso,
                "updatedAt": now_iso,
                "reviewedAt": None,
            }
        )

        if auto.get("requiresApproval") and not approved_approval_id:
            approval_id = f"apr-auto-{uuid.uuid4().hex[:10]}"
            digest = hashlib.sha256(f"{auto['id']}:{task_id}:{idem_key}".encode("utf-8")).hexdigest()
            expires = format_utc_iso(datetime.now(timezone.utc) + timedelta(hours=12))
            await self._sup.db_create_approval(
                {
                    "id": approval_id,
                    "agentId": str(target_agent or "agent-ceo-root"),
                    "taskId": task_id,
                    "runId": run_id,
                    "sessionId": None,
                    "workspaceRoot": canon_ws,
                    "actionType": "external_send",
                    "requestSummary": f"Approve automation '{auto['name']}' run ({trigger_source})",
                    "targetPathsJson": "[]",
                    "commandDigest": None,
                    "actionDigest": digest,
                    "riskClass": "high",
                    "decision": "pending",
                    "decidedBy": None,
                    "consumedAt": None,
                    "createdAt": now_iso,
                    "expiresAt": expires,
                    "decidedAt": None,
                }
            )
            created_resp = await self._sup.db_create_automation_run(
                {
                    "id": run_id,
                    "automationId": automation_id,
                    "idempotencyKey": idem_key,
                    "triggerSource": trigger_source,
                    "triggerPayloadJson": json.dumps(payload_dict, ensure_ascii=False),
                    "taskId": task_id,
                    "status": "waiting_approval",
                    "attempt": 1,
                    "approvalId": approval_id,
                    "nextRunAt": next_run_at,
                }
            )
            return {
                "ok": True,
                "run": created_resp["run"],
                "deduplicated": not bool(created_resp.get("created", True)),
                "taskId": task_id,
                "approvalId": approval_id,
            }

        created_resp = await self._sup.db_create_automation_run(
            {
                "id": run_id,
                "automationId": automation_id,
                "idempotencyKey": idem_key,
                "triggerSource": trigger_source,
                "triggerPayloadJson": json.dumps(payload_dict, ensure_ascii=False),
                "taskId": task_id,
                "status": "running",
                "attempt": 1,
                "approvalId": approved_approval_id,
                "nextRunAt": next_run_at,
            }
        )
        run_rec = dict(created_resp["run"])
        if not bool(created_resp.get("created", True)):
            return {"ok": True, "run": run_rec, "deduplicated": True, "taskId": run_rec.get("taskId")}

        coro = self._execute_with_retries(auto, run_rec, rendered_prompt, canon_ws)
        if wait_for_completion:
            final_run = await coro
            return {"ok": True, "run": final_run, "deduplicated": False, "taskId": task_id}

        bg_task = asyncio.create_task(coro, name=f"auto-{run_id}")
        self._active_run_tasks[run_id] = bg_task
        bg_task.add_done_callback(lambda _: self._active_run_tasks.pop(run_id, None))
        return {"ok": True, "run": run_rec, "deduplicated": False, "taskId": task_id}

    async def resume_approved_run(self, run_id: str, approval_id: str) -> dict[str, Any]:
        run_rec = await self._sup.db_get_automation_run(run_id)
        if run_rec is None:
            raise AutomationError(f"Unknown automation run '{run_id}'", code="not_found", status_code=404)
        if run_rec.get("status") != "waiting_approval":
            raise AutomationError(f"Automation run '{run_id}' is not waiting for approval")
        if run_rec.get("approvalId") != approval_id:
            raise AutomationError("Approval ID does not match automation run")

        approvals = await self._sup.db_list_approvals(limit=200)
        matched = next((a for a in approvals if a.get("id") == approval_id), None)
        if matched is None or matched.get("decision") != "approved":
            raise AutomationError("Approval has not been granted by operator", status_code=403)

        auto = await self._sup.db_get_automation(str(run_rec["automationId"]))
        if auto is None:
            raise AutomationError("Parent automation not found", code="not_found", status_code=404)

        payload_dict = json.loads(run_rec.get("triggerPayloadJson") or "{}")
        rendered = _render_prompt_template(
            str(auto["promptTemplate"]),
            automation=auto,
            trigger_source=str(run_rec["triggerSource"]),
            payload=payload_dict,
        )
        ws_raw = str(auto.get("workspaceRoot") or ".").strip() or "."
        canon_ws = str((await self._sup.canonicalize_workspace(ws_raw))["workspaceRoot"])
        if run_rec.get("taskId"):
            try:
                await self._sup.db_transition_task(str(run_rec["taskId"]), "queued")
            except Exception:
                pass
        updated = await self._sup.db_update_automation_run({"id": run_id, "status": "running"})
        final_run = await self._execute_with_retries(auto, updated, rendered, canon_ws)
        return {"ok": True, "run": final_run}

    async def _execute_with_retries(
        self,
        auto: dict[str, Any],
        run_rec: dict[str, Any],
        prompt: str,
        canon_ws: str,
    ) -> dict[str, Any]:
        run_id = str(run_rec["id"])
        task_id = str(run_rec["taskId"])
        max_retries = max(0, int(auto.get("maxRetries") or 0))
        backoff_s = min(5, max(0, int(auto.get("retryBackoffS") or 1)))
        exec_target = str(auto.get("executionTarget") or "ceo")
        target_agent = auto.get("targetAgentId")

        attempt = int(run_rec.get("attempt") or 1)
        last_err = ""
        while True:
            try:
                result_summary = await self._invoke_execution_pipeline(
                    exec_target=exec_target,
                    target_agent_id=target_agent,
                    task_id=task_id,
                    prompt=prompt,
                    workspace_root=canon_ws,
                )
                try:
                    t_cur = await self._sup.db_get_task(task_id)
                    if t_cur.get("status") in ("todo", "queued", "doing", "blocked"):
                        await self._sup.db_transition_task(
                            task_id, "done", result_summary=result_summary[:1000]
                        )
                except Exception:
                    pass
                return await self._sup.db_update_automation_run(
                    {
                        "id": run_id,
                        "status": "completed",
                        "attempt": attempt,
                        "resultSummary": result_summary[:1200],
                        "errorDetail": None,
                    }
                )
            except asyncio.CancelledError:
                try:
                    t_cur = await self._sup.db_get_task(task_id)
                    if t_cur.get("status") in ("todo", "queued", "doing", "blocked"):
                        await self._sup.db_transition_task(
                            task_id, "cancelled", result_summary="Automation run cancelled"
                        )
                except Exception:
                    pass
                return await self._sup.db_update_automation_run(
                    {
                        "id": run_id,
                        "status": "cancelled",
                        "attempt": attempt,
                        "errorDetail": "Cancelled by operator",
                    }
                )
            except Exception as exc:
                last_err = str(exc) or exc.__class__.__name__
                if attempt <= max_retries:
                    attempt += 1
                    await self._sup.db_update_automation_run(
                        {
                            "id": run_id,
                            "status": "retrying",
                            "attempt": attempt,
                            "errorDetail": f"Attempt failed ({last_err}); retrying",
                        }
                    )
                    if backoff_s > 0:
                        await asyncio.sleep(backoff_s)
                    await self._sup.db_update_automation_run(
                        {"id": run_id, "status": "running", "attempt": attempt}
                    )
                    continue
                terminal_status = "dead_letter" if max_retries > 0 else "failed"
                try:
                    t_cur = await self._sup.db_get_task(task_id)
                    if t_cur.get("status") in ("todo", "queued", "doing", "blocked"):
                        await self._sup.db_transition_task(
                            task_id, "failed", error_summary=last_err[:500]
                        )
                except Exception:
                    pass
                return await self._sup.db_update_automation_run(
                    {
                        "id": run_id,
                        "status": terminal_status,
                        "attempt": attempt,
                        "errorDetail": last_err[:1000],
                    }
                )

    async def _invoke_execution_pipeline(
        self,
        *,
        exec_target: str,
        target_agent_id: str | None,
        task_id: str,
        prompt: str,
        workspace_root: str,
    ) -> str:
        if exec_target in ("ceo", "delegation"):
            ceo = self._ceo_provider() if self._ceo_provider else None
            if ceo is None:
                raise AutomationError("CEO orchestrator unavailable in active runtime")
            res = await ceo.handle_turn(
                message=prompt,
                workspace_root=workspace_root,
                allow_delegation=True if exec_target == "delegation" else None,
            )
            return str(res.get("reply") or res.get("summary") or f"CEO executed task {task_id}")

        orch = self._orchestrator_provider() if self._orchestrator_provider else None
        if orch is None:
            raise AutomationError("AsyncOrchestrator unavailable in active runtime")
        dispatch_out = await orch.dispatch_task(
            task_id=task_id,
            agent_id=target_agent_id,
            execution_mode="langgraph",
            wait_for_completion=True,
        )
        return str((dispatch_out or {}).get("resultSummary") or f"Dispatched task {task_id}")

    async def verify_and_trigger_webhook(
        self,
        automation_id: str,
        *,
        raw_body: bytes,
        signature_header: str | None,
        timestamp_header: str | None,
        nonce_header: str | None,
        wait_for_completion: bool = True,
    ) -> dict[str, Any]:
        auto = await self._sup.db_get_automation(automation_id)
        if auto is None:
            raise AutomationError(f"Unknown webhook automation '{automation_id}'", code="not_found", status_code=404)
        if auto.get("triggerType") != "webhook":
            raise AutomationError(
                f"Automation '{automation_id}' is not configured as a webhook trigger",
                status_code=400,
            )

        sig_raw = (signature_header or "").strip()
        ts_raw = (timestamp_header or "").strip()
        nonce = (nonce_header or "").strip()
        if not sig_raw or not ts_raw or not nonce:
            raise AutomationError(
                "Missing required webhook security headers (signature, timestamp, nonce)",
                code="missing_headers",
                status_code=401,
            )

        trigger_cfg = json.loads(auto.get("triggerConfigJson") or "{}")
        max_skew = int(trigger_cfg.get("maxSkewSeconds") or 300)
        try:
            req_dt = (
                datetime.fromtimestamp(float(ts_raw), tz=timezone.utc)
                if ts_raw.replace(".", "", 1).isdigit()
                else parse_utc_iso(ts_raw)
            )
        except Exception as exc:
            raise AutomationError("Malformed webhook timestamp header", status_code=401) from exc

        skew = abs((datetime.now(timezone.utc) - req_dt).total_seconds())
        if skew > max_skew:
            raise AutomationError(
                f"Webhook timestamp outside allowed skew window ({int(skew)}s > {max_skew}s)",
                code="stale_timestamp",
                status_code=401,
            )

        sec_resp = await self._sup.get_webhook_secret(automation_id, status_only=False)
        secret = str(sec_resp.get("secret") or "") if sec_resp.get("hasSecret") else ""
        if not secret:
            raise AutomationError("Webhook secret missing in Rust Vault", status_code=500)

        expected = sign_webhook_payload(secret, raw_body, ts_raw, nonce)
        provided_norm = sig_raw if sig_raw.startswith("sha256=") else f"sha256={sig_raw}"
        if not hmac.compare_digest(expected.lower(), provided_norm.lower()):
            raise AutomationError("Invalid webhook HMAC signature", code="bad_signature", status_code=401)

        try:
            await self._sup.db_verify_webhook_nonce(
                automation_id, nonce, ttl_seconds=max(120, max_skew * 2)
            )
        except Exception as exc:
            raise AutomationError(f"Webhook replay rejected: {exc}", code="replay_rejected", status_code=409) from exc

        try:
            parsed_body = json.loads(raw_body.decode("utf-8")) if raw_body else {}
        except Exception:
            parsed_body = {"raw": raw_body.decode("utf-8", errors="replace")[:2000]}
        if not isinstance(parsed_body, dict):
            parsed_body = {"data": parsed_body}

        return await self.trigger_automation(
            automation_id,
            trigger_source="webhook",
            trigger_payload=parsed_body,
            idempotency_key=f"wh:{automation_id}:{nonce}",
            wait_for_completion=wait_for_completion,
        )

    async def cancel_run(self, run_id: str) -> dict[str, Any]:
        task = self._active_run_tasks.get(run_id)
        if task is not None and not task.done():
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass
        updated = await self._sup.db_update_automation_run(
            {"id": run_id, "status": "cancelled", "errorDetail": "Cancelled by operator"}
        )
        if updated.get("taskId"):
            try:
                t_cur = await self._sup.db_get_task(str(updated["taskId"]))
                if t_cur.get("status") in ("todo", "queued", "doing", "blocked"):
                    await self._sup.db_transition_task(
                        str(updated["taskId"]), "cancelled", result_summary="Automation run cancelled"
                    )
            except Exception:
                pass
        return {"ok": True, "run": updated}

    async def handle_event(
        self, event_type: str, payload: dict[str, Any] | None = None, *, source_id: str = ""
    ) -> list[dict[str, Any]]:
        automations = await self._sup.db_list_automations()
        results: list[dict[str, Any]] = []
        payload_dict = dict(payload or {})
        for auto in automations:
            if not auto.get("enabled"):
                continue
            ttype = str(auto.get("triggerType"))
            cfg = json.loads(auto.get("triggerConfigJson") or "{}")
            matched = False
            if ttype == "event" and event_type in (cfg.get("eventTypes") or []):
                matched = True
            elif ttype == "task_completed" and event_type in ("task.completed", "task.done", "task.failed"):
                statuses = cfg.get("statusFilter") or ["done"]
                if str(payload_dict.get("status") or "done") in statuses:
                    matched = True
            elif ttype == "integration_event" and event_type == "integration.event":
                if str(cfg.get("integrationId") or "") == str(payload_dict.get("integrationId") or ""):
                    wanted_kind = cfg.get("eventKind")
                    matched = not wanted_kind or str(wanted_kind) == str(payload_dict.get("eventKind") or "")
            if not matched:
                continue
            idem = f"evt:{auto['id']}:{event_type}:{source_id}" if source_id else None
            res = await self.trigger_automation(
                str(auto["id"]),
                trigger_source=event_type,
                trigger_payload=payload_dict,
                idempotency_key=idem,
                wait_for_completion=True,
            )
            results.append(res)
        return results

    async def tick_once(self, *, now_utc: datetime | None = None) -> list[dict[str, Any]]:
        now_dt = (now_utc or datetime.now(timezone.utc)).astimezone(timezone.utc)
        now_iso = format_utc_iso(now_dt)
        automations = await self._sup.db_list_automations()
        triggered: list[dict[str, Any]] = []
        for auto in automations:
            if not auto.get("enabled"):
                continue
            ttype = str(auto.get("triggerType"))
            if ttype not in ("interval", "cron"):
                continue
            next_run = auto.get("nextRunAt")
            if not next_run or str(next_run) > now_iso:
                continue
            idem = f"sched:{auto['id']}:{next_run}"
            res = await self.trigger_automation(
                str(auto["id"]),
                trigger_source=ttype,
                trigger_payload={"scheduledAt": next_run},
                idempotency_key=idem,
                wait_for_completion=True,
            )
            triggered.append(res)
        return triggered

    def start_background_loop(self, *, poll_interval_s: float = 15.0) -> None:
        if self._scheduler_task is not None and not self._scheduler_task.done():
            return
        self._stop_event.clear()

        async def _loop() -> None:
            while not self._stop_event.is_set():
                try:
                    await self.tick_once()
                except Exception:
                    pass
                try:
                    await asyncio.wait_for(self._stop_event.wait(), timeout=poll_interval_s)
                except asyncio.TimeoutError:
                    continue

        self._scheduler_task = asyncio.create_task(_loop(), name="atelier-automation-scheduler")

    async def shutdown(self) -> None:
        self._stop_event.set()
        if self._scheduler_task is not None and not self._scheduler_task.done():
            self._scheduler_task.cancel()
            try:
                await self._scheduler_task
            except (asyncio.CancelledError, Exception):
                pass
        for t in list(self._active_run_tasks.values()):
            if not t.done():
                t.cancel()
        self._active_run_tasks.clear()
