"""Phase 7 Durable Agent-to-Agent Mailbox with Delivery Guarantees & Context Filtering."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import json
from typing import Any
import uuid

from supervisor_client import SupervisorClientProtocol

HIGH_SIGNAL_CEO_MESSAGE_TYPES = frozenset(
    {"clarification_request", "completion_delivery", "failure_report", "escalation", "task_handoff"}
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class MailboxService:
    """Backend-validated durable subagent tree messaging."""

    def __init__(self, supervisor: SupervisorClientProtocol) -> None:
        self._sup = supervisor
        self._waiters: dict[str, list[asyncio.Event]] = {}

    def _notify_waiters(self, recipient_agent_id: str) -> None:
        for ev in list(self._waiters.get(recipient_agent_id, [])):
            ev.set()

    async def _emit_message_event(self, event_type: str, msg: dict[str, Any]) -> None:
        try:
            await self._sup.db_append_event(
                {
                    "eventId": f"evt-msg-{uuid.uuid4().hex[:12]}",
                    "schemaVersion": 1,
                    "correlationId": str(msg.get("taskId") or msg.get("activationId") or msg.get("id")),
                    "agentId": str(msg.get("senderAgentId") or ""),
                    "runId": None,
                    "sessionId": None,
                    "taskId": msg.get("taskId"),
                    "eventType": event_type,
                    "source": "mailbox",
                    "occurredAt": utc_now_iso(),
                    "payloadJson": json.dumps(
                        {
                            "messageId": msg.get("id"),
                            "recipientAgentId": msg.get("recipientAgentId"),
                            "messageType": msg.get("messageType"),
                            "deliveryState": msg.get("deliveryState"),
                            "hops": msg.get("hops"),
                        },
                        ensure_ascii=False,
                    ),
                    "redacted": False,
                }
            )
        except Exception:
            pass

    async def send_message(
        self,
        *,
        root_agent_id: str,
        sender_agent_id: str,
        recipient_agent_id: str,
        message_type: str,
        payload: dict[str, Any],
        task_id: str | None = None,
        activation_id: str | None = None,
        in_reply_to: str | None = None,
        idempotency_key: str | None = None,
        team_id: str | None = None,
        hops: int = 0,
    ) -> dict[str, Any]:
        resp = await self._sup.db_send_agent_message(
            {
                "idempotencyKey": idempotency_key,
                "teamId": team_id or root_agent_id,
                "rootAgentId": root_agent_id,
                "senderAgentId": sender_agent_id,
                "recipientAgentId": recipient_agent_id,
                "taskId": task_id,
                "activationId": activation_id,
                "inReplyTo": in_reply_to,
                "messageType": message_type,
                "payloadJson": json.dumps(payload, ensure_ascii=False),
                "hops": hops,
            }
        )
        msg = dict(resp.get("message") or {})
        if not resp.get("deduplicated") and msg:
            await self._emit_message_event("agent.message.created", msg)
            self._notify_waiters(recipient_agent_id)
        return resp

    async def deliver(self, message_id: str) -> dict[str, Any]:
        msg = await self._sup.db_transition_agent_message(message_id, "deliver")
        await self._emit_message_event("agent.message.delivered", msg)
        self._notify_waiters(str(msg.get("recipientAgentId") or ""))
        return msg

    async def acknowledge(self, message_id: str) -> dict[str, Any]:
        msg = await self._sup.db_transition_agent_message(message_id, "ack")
        await self._emit_message_event("agent.message.acknowledged", msg)
        return msg

    async def mark_failed(self, message_id: str, error_detail: str) -> dict[str, Any]:
        msg = await self._sup.db_transition_agent_message(message_id, "fail", error_detail=error_detail)
        await self._emit_message_event("agent.message.failed", msg)
        return msg

    async def retry(self, message_id: str, error_detail: str | None = None) -> dict[str, Any]:
        return await self._sup.db_transition_agent_message(message_id, "retry", error_detail=error_detail)

    async def list_inbox(
        self,
        *,
        recipient_agent_id: str,
        root_agent_id: str | None = None,
        task_id: str | None = None,
        delivery_state: str | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        return await self._sup.db_list_agent_messages(
            recipient_agent_id=recipient_agent_id,
            root_agent_id=root_agent_id,
            task_id=task_id,
            delivery_state=delivery_state,
            limit=limit,
        )

    async def wait_for_messages(
        self,
        *,
        recipient_agent_id: str,
        task_id: str | None = None,
        timeout_s: float = 15.0,
    ) -> list[dict[str, Any]]:
        existing = await self.list_inbox(
            recipient_agent_id=recipient_agent_id,
            task_id=task_id,
            delivery_state="pending",
            limit=50,
        )
        if existing:
            return existing

        ev = asyncio.Event()
        bucket = self._waiters.setdefault(recipient_agent_id, [])
        bucket.append(ev)
        try:
            await asyncio.wait_for(ev.wait(), timeout=timeout_s)
        except asyncio.TimeoutError:
            pass
        finally:
            if recipient_agent_id in self._waiters and ev in self._waiters[recipient_agent_id]:
                self._waiters[recipient_agent_id].remove(ev)
        return await self.list_inbox(
            recipient_agent_id=recipient_agent_id,
            task_id=task_id,
            delivery_state="pending",
            limit=50,
        )

    @staticmethod
    def filter_for_ceo_context(
        messages: list[dict[str, Any]], *, max_items: int = 12, max_summary_chars: int = 500
    ) -> list[dict[str, Any]]:
        """Drop noisy low-level progress logs; keep bounded actionable child signals for CEO."""
        filtered: list[dict[str, Any]] = []
        for msg in messages:
            mtype = str(msg.get("messageType") or "")
            if mtype not in HIGH_SIGNAL_CEO_MESSAGE_TYPES:
                continue
            payload: dict[str, Any] = {}
            try:
                raw = json.loads(str(msg.get("payloadJson") or "{}"))
                if isinstance(raw, dict):
                    payload = raw
            except Exception:
                payload = {"summary": str(msg.get("payloadJson") or "")[:max_summary_chars]}
            summary = str(payload.get("summary") or payload.get("message") or payload.get("content") or payload)[:max_summary_chars]
            filtered.append(
                {
                    "id": msg.get("id"),
                    "from": msg.get("senderAgentId"),
                    "taskId": msg.get("taskId"),
                    "type": mtype,
                    "summary": summary,
                    "deliveryState": msg.get("deliveryState"),
                }
            )
            if len(filtered) >= max_items:
                break
        return filtered
