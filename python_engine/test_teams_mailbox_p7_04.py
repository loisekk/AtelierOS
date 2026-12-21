"""Phase 7 Team Task Board & Durable Mailbox Tests (P7-04)."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

ENGINE_DIR = Path(__file__).resolve().parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from mailbox import MailboxService  # noqa: E402
from team_board import TeamBoardService  # noqa: E402


class _TeamMailboxStubSupervisor:
    def __init__(self, workspace: Path) -> None:
        self.workspace = workspace
        self.tasks: dict[str, dict[str, Any]] = {}
        self.meta: dict[str, dict[str, Any]] = {}
        self.agents: dict[str, dict[str, Any]] = {
            "ceo": {"rootAgentId": "ceo", "depth": 0, "delegationPolicyJson": "{\"allowSiblingMessages\":true}"},
            "c1": {"rootAgentId": "ceo", "depth": 1},
            "c2": {"rootAgentId": "ceo", "depth": 1},
            "other-root": {"rootAgentId": "other-root", "depth": 0},
        }
        self.messages: list[dict[str, Any]] = []
        self.idem_msgs: dict[str, dict[str, Any]] = {}
        self.events: list[dict[str, Any]] = []

    async def canonicalize_workspace(self, ws: str, target_path: str | None = None) -> dict[str, Any]:
        return {"workspaceRoot": str(self.workspace)}

    async def db_upsert_task(self, task: dict[str, Any]) -> dict[str, Any]:
        tid = task["id"]
        self.tasks[tid] = dict(task)
        if tid not in self.meta:
            self.meta[tid] = {"taskId": tid, "revision": 1, "status": task["status"], "ownerAgentId": task.get("ownerAgentId")}
        return dict(task)

    async def db_get_task(self, task_id: str) -> dict[str, Any] | None:
        t = self.tasks.get(task_id)
        return dict(t) if t else None

    async def db_list_tasks(self, limit: int = 200) -> list[dict[str, Any]]:
        return [dict(t) for t in self.tasks.values()][:limit]

    async def db_transition_task(self, task_id: str, next_status: str, **kwargs: Any) -> dict[str, Any]:
        t = self.tasks[task_id]
        t["status"] = next_status
        for k, v in kwargs.items():
            if v is not None:
                t[k] = v
        if task_id in self.meta:
            self.meta[task_id]["status"] = next_status
        return dict(t)

    async def db_get_team_task_meta(self, task_id: str) -> dict[str, Any] | None:
        m = self.meta.get(task_id)
        return dict(m) if m else None

    async def db_update_team_task_meta(self, payload: dict[str, Any]) -> dict[str, Any]:
        tid = payload["taskId"]
        m = dict(self.meta.get(tid) or {"taskId": tid, "revision": 1})
        m.update({k: v for k, v in payload.items() if v is not None})
        m["revision"] += 1
        self.meta[tid] = m
        return dict(m)

    async def db_claim_task(self, payload: dict[str, Any]) -> dict[str, Any]:
        tid = payload["taskId"]
        m = self.meta[tid]
        if int(m["revision"]) != int(payload["expectedRevision"]):
            raise RuntimeError("Conflict: stale revision")
        if m.get("claimedByActivationId") and m["claimedByActivationId"] != payload["activationId"]:
            raise RuntimeError("Conflict: already claimed")
        if m.get("ownerAgentId") and m["ownerAgentId"] != payload["agentId"]:
            raise RuntimeError("Forbidden: owner mismatch")
        m["claimedByActivationId"] = payload["activationId"]
        m["ownerAgentId"] = payload["agentId"]
        m["revision"] += 1
        return dict(m)

    async def db_release_task_claim(self, task_id: str, activation_id: str) -> dict[str, Any]:
        m = self.meta[task_id]
        if m.get("claimedByActivationId") != activation_id:
            raise RuntimeError("Conflict: not holder")
        m["claimedByActivationId"] = None
        m["revision"] += 1
        return dict(m)

    async def db_send_agent_message(self, payload: dict[str, Any]) -> dict[str, Any]:
        idem = payload.get("idempotencyKey")
        if idem and idem in self.idem_msgs:
            return {"ok": True, "message": dict(self.idem_msgs[idem]), "deduplicated": True}
        sender = self.agents.get(payload["senderAgentId"])
        recip = self.agents.get(payload["recipientAgentId"])
        root = payload["rootAgentId"]
        if not sender or not recip or sender["rootAgentId"] != root or recip["rootAgentId"] != root:
            raise RuntimeError("Forbidden: Cross-tree message blocked")
        hops = int(payload.get("hops") or 0)
        if hops > 6:
            raise RuntimeError("Forbidden: Hop limit exceeded")
        raw_payload = str(payload.get("payloadJson") or "")
        redacted = raw_payload.replace("sk-secret-value-123456", "[REDACTED]")
        msg = {
            **payload,
            "id": f"msg-{len(self.messages)+1}",
            "payloadJson": redacted,
            "deliveryState": "pending",
            "retryCount": 0,
            "hops": hops,
        }
        self.messages.append(msg)
        if idem:
            self.idem_msgs[idem] = msg
        return {"ok": True, "message": dict(msg), "deduplicated": False}

    async def db_transition_agent_message(self, message_id: str, action: str, error_detail: str | None = None) -> dict[str, Any]:
        for m in self.messages:
            if m["id"] == message_id:
                if action == "deliver":
                    m["deliveryState"] = "delivered"
                elif action == "ack":
                    m["deliveryState"] = "acknowledged"
                elif action == "fail":
                    m["deliveryState"] = "failed"
                    m["errorDetail"] = error_detail
                elif action == "retry":
                    m["deliveryState"] = "pending"
                    m["retryCount"] += 1
                return dict(m)
        raise KeyError(message_id)

    async def db_list_agent_messages(self, **kwargs: Any) -> list[dict[str, Any]]:
        out = list(self.messages)
        if kwargs.get("recipient_agent_id"):
            out = [m for m in out if m.get("recipientAgentId") == kwargs["recipient_agent_id"]]
        if kwargs.get("delivery_state"):
            out = [m for m in out if m.get("deliveryState") == kwargs["delivery_state"]]
        return [dict(m) for m in out]

    async def db_append_event(self, event: dict[str, Any]) -> dict[str, Any]:
        self.events.append(dict(event))
        return {"inserted": True}


class TeamBoardAndMailboxTests(unittest.IsolatedAsyncioTestCase):
    async def test_task_board_claim_dependencies_and_evidence_gate(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            sup = _TeamMailboxStubSupervisor(Path(td))
            board = TeamBoardService(supervisor=sup)

            t1 = await board.create_team_task(
                task_id="t1", title="Base", description="Do T1", root_agent_id="ceo", workspace_root=td
            )
            t2 = await board.create_team_task(
                task_id="t2", title="Followup", description="Do T2", root_agent_id="ceo", workspace_root=td, dependencies=["t1"]
            )
            self.assertIsNotNone(t1["task"])
            self.assertIsNotNone(t2["task"])

            # Dependency blocks t2 until t1 finishes
            with self.assertRaises(RuntimeError):
                await board.claim_task(task_id="t2", activation_id="act-2", agent_id="c2")

            # Claim t1 by c1 -> unauthorized c2 fails & claim cannot be double-claimed
            await board.claim_task(task_id="t1", activation_id="act-1", agent_id="c1")
            with self.assertRaises(RuntimeError):
                await board.claim_task(task_id="t1", activation_id="act-other", agent_id="c2")

            # Claiming 'done' without evidence stays at 'review'
            res_no_ev = await board.complete_with_verification(
                task_id="t1",
                agent_id="c1",
                activation_id="act-1",
                structured_result={"status": "completed", "summary": "Trust me it is done", "evidence": []},
            )
            self.assertFalse(res_no_ev["verified"])
            self.assertEqual(res_no_ev["task"]["status"], "review")

            # Completing with concrete evidence promotes t1 to 'done', unblocking t2!
            res_ev = await board.complete_with_verification(
                task_id="t1",
                agent_id="c1",
                activation_id="act-1",
                structured_result={"status": "completed", "summary": "Verified", "evidence": ["verified output line"]},
            )
            self.assertTrue(res_ev["verified"])
            self.assertEqual(res_ev["task"]["status"], "done")

            dep_ok = await board.check_dependencies("t2")
            self.assertTrue(dep_ok["ready"])
            await board.claim_task(task_id="t2", activation_id="act-2", agent_id="c2")

    async def test_mailbox_isolation_delivery_lifecycle_and_ceo_filtering(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            sup = _TeamMailboxStubSupervisor(Path(td))
            mb = MailboxService(sup)

            # Parent -> child + idempotency
            m1 = await mb.send_message(
                root_agent_id="ceo",
                sender_agent_id="ceo",
                recipient_agent_id="c1",
                message_type="task_handoff",
                payload={"content": "Inspect token sk-secret-value-123456 safely"},
                idempotency_key="k1",
            )
            self.assertFalse(m1["deduplicated"])
            self.assertNotIn("sk-secret-value-123456", m1["message"]["payloadJson"])
            m1_dup = await mb.send_message(
                root_agent_id="ceo",
                sender_agent_id="ceo",
                recipient_agent_id="c1",
                message_type="task_handoff",
                payload={"content": "dup"},
                idempotency_key="k1",
            )
            self.assertTrue(m1_dup["deduplicated"])

            # Authorized sibling message
            m_sib = await mb.send_message(
                root_agent_id="ceo",
                sender_agent_id="c1",
                recipient_agent_id="c2",
                message_type="clarification_request",
                payload={"summary": "Need schema field name"},
            )
            mid = m_sib["message"]["id"]
            self.assertEqual((await mb.deliver(mid))["deliveryState"], "delivered")
            self.assertEqual((await mb.acknowledge(mid))["deliveryState"], "acknowledged")

            # Offline failure -> retry
            m_fail = await mb.send_message(
                root_agent_id="ceo",
                sender_agent_id="c1",
                recipient_agent_id="ceo",
                message_type="completion_delivery",
                payload={"summary": "Finished check"},
            )
            f_id = m_fail["message"]["id"]
            await mb.mark_failed(f_id, "recipient_disconnected")
            retried = await mb.retry(f_id)
            self.assertEqual(retried["deliveryState"], "pending")
            self.assertEqual(retried["retryCount"], 1)

            # Cross-tree message blocked
            with self.assertRaises(RuntimeError):
                await mb.send_message(
                    root_agent_id="ceo",
                    sender_agent_id="c1",
                    recipient_agent_id="other-root",
                    message_type="direct_message",
                    payload={"text": "leak"},
                )

            # Noise filtering keeps CEO context lean
            await mb.send_message(
                root_agent_id="ceo",
                sender_agent_id="c2",
                recipient_agent_id="ceo",
                message_type="progress_update",
                payload={"summary": "Reading line 40"},
            )
            inbox = await mb.list_inbox(recipient_agent_id="ceo", root_agent_id="ceo")
            signals = mb.filter_for_ceo_context(inbox)
            self.assertEqual(len(signals), 1)
            self.assertEqual(signals[0]["type"], "completion_delivery")


if __name__ == "__main__":
    unittest.main()
