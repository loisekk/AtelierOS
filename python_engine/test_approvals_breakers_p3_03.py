"""P3-03 Policy profiles, exact-action single-use approvals, budgets, circuit breakers & verifier tests."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sys
import tempfile
import time
from typing import Any

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent))

import main  # noqa: E402
from approvals import ApprovalGateService, approval_gate, select_acp_permission_outcome  # noqa: E402
from lifecycle import CreateAgentSpec, CreateTaskSpec  # noqa: E402
from orchestrator import AsyncOrchestrator, orchestrator  # noqa: E402
from policy import (  # noqa: E402
    BreakerTrip,
    BudgetConfig,
    ExecutionMonitor,
    PolicyEngine,
    classify_action,
)
from runtime_service import RuntimeSessionManager, runtime_manager  # noqa: E402
from test_lifecycle_p3_01 import _LifecycleMockSupervisor  # noqa: E402
from verifier import CompletionVerifier  # noqa: E402


class _ApprovalBreakMockSupervisor(_LifecycleMockSupervisor):
    """Supervisor stub simulating single-use DB approval consumption + ACP permission roundtrip."""

    def __init__(self, *, emit_permission: bool = True, loop_permission: bool = False) -> None:
        super().__init__()
        self.emit_permission = emit_permission
        self.loop_permission = loop_permission
        self.permission_replies: list[dict[str, Any]] = []
        self.interrupted_sessions: list[str] = []

    async def db_list_approvals(
        self, decision: str | None = None, agent_id: str | None = None, limit: int = 100
    ) -> list[dict[str, Any]]:
        rows = list(self.db_approvals.values())
        if decision:
            rows = [r for r in rows if r.get("decision") == decision]
        if agent_id:
            rows = [r for r in rows if r.get("agentId") == agent_id]
        return rows[:limit]

    async def db_create_approval(self, approval: dict[str, Any]) -> dict[str, Any]:
        aid = str(approval["id"])
        self.db_approvals[aid] = dict(approval)
        return dict(self.db_approvals[aid])

    async def db_decide_approval(
        self, approval_id: str, decision: str, *, decided_by: str | None = None, now_iso: str = ""
    ) -> dict[str, Any]:
        row = self.db_approvals[approval_id]
        if row.get("decision") != "pending":
            raise RuntimeError(f"Approval {approval_id} already finalized ({row.get('decision')})")
        row["decision"] = decision
        row["decidedBy"] = decided_by
        row["decidedAt"] = now_iso or "2026-12-14T00:00:00Z"
        return dict(row)

    async def db_consume_approval(
        self,
        *,
        approval_id: str,
        agent_id: str,
        session_id: str,
        workspace_root: str,
        action_digest: str,
        now_iso: str = "",
    ) -> dict[str, Any]:
        row = self.db_approvals.get(approval_id)
        if not row:
            raise RuntimeError("Approval not found")
        if row.get("decision") != "approved":
            raise RuntimeError(f"Approval decision is '{row.get('decision')}', not 'approved'")
        if row.get("consumedAt"):
            raise RuntimeError("Approval already consumed (replay rejected)")
        if row.get("agentId") != agent_id:
            raise RuntimeError("Agent binding mismatch")
        if row.get("sessionId") != session_id:
            raise RuntimeError("Session binding mismatch")
        if os.path.normcase(str(row.get("workspaceRoot"))) != os.path.normcase(workspace_root):
            raise RuntimeError("Workspace binding mismatch")
        if row.get("actionDigest") != action_digest:
            raise RuntimeError("Action digest mismatch")
        exp = str(row.get("expiresAt") or "")
        now_cmp = now_iso or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        if exp and exp < now_cmp:
            raise RuntimeError("Approval expired")
        row["consumedAt"] = now_cmp
        return dict(row)

    async def interrupt_process(self, session_id: str) -> dict[str, Any]:
        self.interrupted_sessions.append(session_id)
        return await super().interrupt_process(session_id)

    async def write_stdin(
        self, session_id: str, data: str, *, is_base64: bool = False, sensitive: bool = False
    ) -> None:
        for line in data.splitlines():
            if not line.strip():
                continue
            msg = json.loads(line)
            method = msg.get("method")
            req_id = msg.get("id")
            if method == "initialize":
                self._push(
                    session_id,
                    json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "result": {
                                "protocolVersion": 1,
                                "agentInfo": {"name": "OpenCodeP303", "version": "1.19.6"},
                                "agentCapabilities": {"loadSession": True},
                            },
                        }
                    )
                    + "\n",
                )
            elif method == "session/new":
                self._push(
                    session_id,
                    json.dumps({"jsonrpc": "2.0", "id": req_id, "result": {"sessionId": f"up_{session_id}"}})
                    + "\n",
                )
            elif method == "session/prompt":
                if self.loop_permission:
                    # Emit 4 identical permission requests to trigger repeated_identical_actions circuit breaker
                    for idx in range(4):
                        self._push(
                            session_id,
                            json.dumps(
                                {
                                    "jsonrpc": "2.0",
                                    "id": 900 + idx,
                                    "method": "session/request_permission",
                                    "params": {
                                        "sessionId": f"up_{session_id}",
                                        "toolCall": {
                                            "toolCallId": f"tc-loop-{idx}",
                                            "title": "Read README",
                                            "kind": "read",
                                            "locations": [{"path": "README.md"}],
                                            "rawInput": {"path": "README.md"},
                                        },
                                        "options": [
                                            {"optionId": "opt-always", "name": "Always", "kind": "allow_always"},
                                            {"optionId": "opt-once", "name": "Allow once", "kind": "allow_once"},
                                            {"optionId": "opt-deny", "name": "Reject", "kind": "reject_once"},
                                        ],
                                    },
                                }
                            )
                            + "\n",
                        )
                    self._pending_prompt_req = (session_id, req_id)
                elif self.emit_permission:
                    self._pending_prompt_req = (session_id, req_id)
                    self._push(
                        session_id,
                        json.dumps(
                            {
                                "jsonrpc": "2.0",
                                "id": 77,
                                "method": "session/request_permission",
                                "params": {
                                    "sessionId": f"up_{session_id}",
                                    "toolCall": {
                                        "toolCallId": "tc-write-1",
                                        "title": "Edit src/app.py",
                                        "kind": "edit",
                                        "locations": [{"path": "src/app.py"}],
                                        "rawInput": {"path": "src/app.py", "patch": "+1"},
                                    },
                                    "options": [
                                        {"optionId": "opt-always", "name": "Always", "kind": "allow_always"},
                                        {"optionId": "opt-once", "name": "Allow once", "kind": "allow_once"},
                                        {"optionId": "opt-deny", "name": "Reject", "kind": "reject_once"},
                                    ],
                                },
                            }
                        )
                        + "\n",
                    )
                else:
                    self._push(
                        session_id,
                        json.dumps({"jsonrpc": "2.0", "id": req_id, "result": {"stopReason": "end_turn"}}) + "\n",
                    )
            elif "id" in msg and "result" in msg and "method" not in msg:
                # Response to server session/request_permission
                self.permission_replies.append(msg)
                if self.loop_permission and len(self.permission_replies) < 4:
                    continue
                pending = getattr(self, "_pending_prompt_req", None)
                if pending and pending[0] == session_id:
                    self._pending_prompt_req = None
                    self._push(
                        session_id,
                        json.dumps({"jsonrpc": "2.0", "id": pending[1], "result": {"stopReason": "end_turn"}}) + "\n",
                    )


def _test_policy_profiles_and_containment() -> None:
    engine = PolicyEngine()
    with tempfile.TemporaryDirectory() as tmp:
        ws = Path(tmp) / "workspace"
        ws.mkdir()

        # 1. Traversal outside workspace fails closed across profiles
        outside = classify_action(
            agent_id="a1",
            run_id="r1",
            session_id="s1",
            workspace_root=str(ws),
            tool_call={"kind": "edit", "locations": [{"path": "../../etc/passwd"}]},
        )
        assert not outside.all_targets_inside_workspace
        assert outside.risk_class == "critical"
        for profile in ("read_only", "workspace_approve_writes", "supervised_auto_edits"):
            d = engine.evaluate(PolicyEngine.parse_profile(profile), outside)
            assert d.decision == "deny", f"Traversal must deny under {profile}, got {d}"

        # 2. Sensitive file (.env) under supervised_auto_edits still cannot auto-write
        env_edit = classify_action(
            agent_id="a1",
            run_id="r1",
            session_id="s1",
            workspace_root=str(ws),
            tool_call={"kind": "edit", "locations": [{"path": ".env"}], "rawInput": {"path": ".env"}},
        )
        assert env_edit.touches_sensitive_path
        d_env = engine.evaluate(PolicyEngine.parse_profile("supervised_auto_edits"), env_edit)
        assert d_env.decision == "require_approval"

        # 3. Safe workspace write requires approval under workspace_approve_writes, auto-allows under supervised_auto_edits
        safe_edit = classify_action(
            agent_id="a1",
            run_id="r1",
            session_id="s1",
            workspace_root=str(ws),
            tool_call={"kind": "edit", "locations": [{"path": "src/main.py"}], "rawInput": {"path": "src/main.py"}},
        )
        assert engine.evaluate(PolicyEngine.parse_profile("read_only"), safe_edit).decision == "deny"
        assert engine.evaluate(PolicyEngine.parse_profile("workspace_approve_writes"), safe_edit).decision == "require_approval"
        assert engine.evaluate(PolicyEngine.parse_profile("supervised_auto_edits"), safe_edit).decision == "allow_auto"

        # 4. Never select allow_always when allow_once is absent or present
        assert select_acp_permission_outcome(
            [{"optionId": "always", "kind": "allow_always"}, {"optionId": "once", "kind": "allow_once"}],
            allow=True,
        )["outcome"]["optionId"] == "once"
        assert select_acp_permission_outcome(
            [{"optionId": "always", "kind": "allow_always"}, {"optionId": "deny", "kind": "reject_once"}],
            allow=True,
        )["outcome"]["optionId"] == "deny"


def _test_budgets_and_breakers() -> None:
    mon = ExecutionMonitor(budget=BudgetConfig(max_steps=2, max_tool_requests=3, gateway_request_budget=1, transcript_bytes_limit=5000))
    mon.record_step()
    mon.record_step()
    try:
        mon.record_step()
        raise AssertionError("Expected excessive_turns breaker")
    except BreakerTrip as trip:
        assert trip.code == "excessive_turns"
        assert trip.should_retry is False

    # Omitted CLI usage stays None; gateway usage stays tracked cleanly and triggers budget
    mon2 = ExecutionMonitor(budget=BudgetConfig(gateway_request_budget=1, retry_budget=0))
    mon2.record_cli_usage(None)
    assert mon2.cli_native_usage is None
    mon2.record_gateway_call({"prompt_tokens": 10, "completion_tokens": 5})
    assert mon2.snapshot()["gatewayApiUsage"]["total_tokens"] == 15
    assert mon2.snapshot()["cliNativeUsage"] is None
    try:
        mon2.record_gateway_call({"prompt_tokens": 1})
        raise AssertionError("Expected budget_exhaustion")
    except BreakerTrip as trip:
        assert trip.code == "budget_exhaustion"

    mon3 = ExecutionMonitor()
    mon3.record_error("SyntaxError line 1")
    mon3.record_error("SyntaxError line 1")
    try:
        mon3.record_error("SyntaxError line 1")
        raise AssertionError("Expected repeated_identical_errors")
    except BreakerTrip as trip:
        assert trip.code == "repeated_identical_errors"

    mon4 = ExecutionMonitor(budget=BudgetConfig(transcript_bytes_limit=4096))
    try:
        mon4.record_output_bytes(5000)
        raise AssertionError("Expected excessive_output")
    except BreakerTrip as trip:
        assert trip.code == "excessive_output"


async def _test_acp_single_use_approval_and_replay_and_breaker() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        ws = Path(tmp) / "repo"
        ws.mkdir()

        # 1. Exact-action approval through live AsyncOrchestrator + ACP permission hook
        sup = _ApprovalBreakMockSupervisor(emit_permission=True)
        rt = RuntimeSessionManager()
        orch = AsyncOrchestrator(runtime_mgr=rt, max_concurrent_agents=2)
        orch.configure(supervisor=sup)

        await orch.create_agent(
            CreateAgentSpec(
                id="agent-apr-1",
                display_name="Coder Approval",
                runtime_adapter="opencode",
                workspace_root=str(ws),
                policy_profile={"profile": "workspace_approve_writes"},
            )
        )
        await orch.create_task(
            CreateTaskSpec(
                id="task-apr-1",
                title="Modify src/app.py",
                description="Edit src/app.py cleanly",
                owner_agent_id="agent-apr-1",
                execution_mode="direct",
            )
        )

        run_task = asyncio.create_task(orch.dispatch_task("task-apr-1", wait=True))

        # Wait until persistent pending approval appears
        pending_row: dict[str, Any] | None = None
        for _ in range(50):
            rows = await approval_gate.list_approvals(decision="pending", agent_id="agent-apr-1")
            if rows:
                pending_row = rows[0]
                break
            await asyncio.sleep(0.03)
        assert pending_row is not None, "Expected ACP session/request_permission to create persistent ApprovalRequest"
        assert pending_row["actionType"] == "fs_write"
        assert pending_row["riskClass"] == "medium"
        assert pending_row["actionDigest"]

        # Verify mismatched actionDigest is rejected
        try:
            await approval_gate.decide_approval(
                approval_id=pending_row["id"],
                decision="approved",
                expected_action_digest="0000_wrong_digest",
            )
            raise AssertionError("Expected actionDigest mismatch rejection")
        except ValueError:
            pass

        # Approve exact digest
        await approval_gate.decide_approval(
            approval_id=pending_row["id"],
            decision="approved",
            decided_by="human-reviewer",
            expected_action_digest=pending_row["actionDigest"],
        )

        result = await run_task
        assert result["status"] == "review"
        assert sup.permission_replies, "Expected ACP reply written back to supervised child"
        assert sup.permission_replies[-1]["result"]["outcome"]["optionId"] == "opt-once"
        assert sup.db_approvals[pending_row["id"]]["consumedAt"] is not None

        # Replay attack must fail closed!
        try:
            await approval_gate.consume_approved_action(
                approval_id=pending_row["id"],
                agent_id="agent-apr-1",
                session_id=pending_row["sessionId"],
                workspace_root=str(ws),
                action_digest=pending_row["actionDigest"],
            )
            raise AssertionError("Replaying an already consumed approval must raise")
        except RuntimeError as exc:
            assert "already consumed" in str(exc).lower()

        # 2. Repeated identical actions circuit breaker halts execution without auto-retry
        sup_loop = _ApprovalBreakMockSupervisor(loop_permission=True)
        rt_loop = RuntimeSessionManager()
        orch_loop = AsyncOrchestrator(runtime_mgr=rt_loop)
        orch_loop.configure(supervisor=sup_loop)

        await orch_loop.create_agent(
            CreateAgentSpec(
                id="agent-loop-1",
                display_name="Looping Agent",
                runtime_adapter="opencode",
                workspace_root=str(ws),
                policy_profile={"profile": "read_only"},
            )
        )
        await orch_loop.create_task(
            CreateTaskSpec(
                id="task-loop-1",
                title="Stall test",
                description="Trigger identical loop breaker",
                owner_agent_id="agent-loop-1",
                execution_mode="direct",
            )
        )
        loop_res = await orch_loop.dispatch_task("task-loop-1", timeout_s=3.0, wait=True)
        assert loop_res["status"] == "failed", f"Expected breaker or timeout failure, got {loop_res}"
        await orch.shutdown()
        await orch_loop.shutdown()


async def _test_completion_verifier() -> None:
    verifier = CompletionVerifier()
    with tempfile.TemporaryDirectory() as tmp:
        ws = Path(tmp) / "repo"
        ws.mkdir()
        (ws / "test_pass.py").write_text("assert 1 + 1 == 2\n", encoding="utf-8")
        (ws / "test_fail.py").write_text("assert False, 'boom'\n", encoding="utf-8")

        task = {"id": "t-ver-1", "acceptanceCriteria": "pytest tests pass"}

        # 1. Missing/unauthorized test must NOT mark 'done'
        r_unauth = await verifier.verify_task_completion(
            task=task,
            workspace_root=str(ws),
            process_exit_code=0,
            stop_reason="end_turn",
            test_command=[sys.executable, "test_pass.py"],
            authorize_test_run=False,
        )
        assert r_unauth.passed is False
        assert r_unauth.recommended_status == "review"
        assert r_unauth.tests_executed is False

        # 2. Shell injection metacharacters in test_command rejected fail-closed
        r_inject = await verifier.verify_task_completion(
            task=task,
            workspace_root=str(ws),
            process_exit_code=0,
            test_command=[sys.executable, "test_pass.py && echo pwn"],
            authorize_test_run=True,
        )
        assert r_inject.passed is False
        assert r_inject.recommended_status == "review"

        # 3. Failing test marks task 'failed'
        r_fail = await verifier.verify_task_completion(
            task=task,
            workspace_root=str(ws),
            process_exit_code=0,
            test_command=[sys.executable, "test_fail.py"],
            authorize_test_run=True,
        )
        assert r_fail.passed is False
        assert r_fail.recommended_status == "failed"
        assert r_fail.test_exit_code != 0

        # 4. Passing authorized test marks task 'done'
        r_ok = await verifier.verify_task_completion(
            task=task,
            workspace_root=str(ws),
            process_exit_code=0,
            stop_reason="end_turn",
            artifacts=["test_pass.py"],
            test_command=[sys.executable, "test_pass.py"],
            authorize_test_run=True,
        )
        assert r_ok.passed is True
        assert r_ok.recommended_status == "done"
        assert r_ok.tests_passed is True


def _test_http_approval_and_verify_endpoints() -> None:
    os.environ["ATELIER_GATEWAY_TOKEN"] = "p3-03-approval-token-001"
    sup = _ApprovalBreakMockSupervisor()
    orchestrator.configure(supervisor=sup)
    headers = {"Authorization": "Bearer p3-03-approval-token-001"}

    try:
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp) / "repo"
            ws.mkdir()
            (ws / "ok.py").write_text("print('verified')\n", encoding="utf-8")

            with TestClient(main.app) as client:
                # 1. Auth required
                assert client.get("/api/approvals").status_code == 401

                # 2. Evaluate policy endpoint rejects traversal and flags workspace write
                ev_bad = client.post(
                    "/api/approvals/evaluate",
                    headers=headers,
                    json={
                        "agentId": "a1",
                        "workspaceRoot": str(ws),
                        "policyProfile": "workspace_approve_writes",
                        "toolCall": {"kind": "edit", "locations": [{"path": "../escape.txt"}]},
                    },
                )
                assert ev_bad.status_code == 200
                assert ev_bad.json()["decision"] == "deny"
                assert ev_bad.json()["allowAlwaysPermitted"] is False

                # 3. Capabilities report honest ACP approval limitation
                caps = client.get("/api/runtimes/capabilities", headers=headers).json()["capabilities"]
                assert caps["opencode"]["approvalEnforcement"] == "acp_permission_hook"
                assert caps["opencode"]["isolationClassDefault"] == "host_supervised"

                # 4. Create pending approval & decide via HTTP
                ag = asyncio.run(
                    orchestrator.create_agent(
                        CreateAgentSpec(
                            id="http-agent-1",
                            display_name="HTTP Agent",
                            runtime_adapter="opencode",
                            workspace_root=str(ws),
                        )
                    )
                )
                classified = classify_action(
                    agent_id=ag["id"],
                    run_id="run-http",
                    session_id="sess-http",
                    workspace_root=str(ws),
                    tool_call={"kind": "execute", "rawInput": {"command": "pytest -q"}},
                )
                apr = asyncio.run(
                    approval_gate.create_explicit_approval(
                        agent_id=ag["id"],
                        run_id="run-http",
                        session_id="sess-http",
                        workspace_root=str(ws),
                        classified=classified,
                    )
                )
                listed = client.get("/api/approvals?decision=pending", headers=headers)
                assert listed.status_code == 200
                assert any(a["id"] == apr["id"] for a in listed.json()["approvals"])

                decided = client.post(
                    f"/api/approvals/{apr['id']}/decide",
                    headers=headers,
                    json={
                        "decision": "approved",
                        "decidedBy": "admin",
                        "expectedActionDigest": apr["actionDigest"],
                    },
                )
                assert decided.status_code == 200
                assert decided.json()["approval"]["decision"] == "approved"

                # 5. Task explicit verify promotes review -> done when authorized test passes
                t_obj = asyncio.run(
                    orchestrator.create_task(
                        CreateTaskSpec(
                            id="task-verify-http",
                            description="Run ok script",
                            acceptance_criteria="tests pass",
                            owner_agent_id=ag["id"],
                        )
                    )
                )
                asyncio.run(sup.db_transition_task(t_obj["id"], "queued"))
                asyncio.run(sup.db_transition_task(t_obj["id"], "doing"))
                asyncio.run(sup.db_transition_task(t_obj["id"], "review"))
                ver = client.post(
                    f"/api/orchestrator/tasks/{t_obj['id']}/verify",
                    headers=headers,
                    json={
                        "testCommand": [sys.executable, "ok.py"],
                        "authorizeTestRun": True,
                        "requireTests": True,
                        "artifacts": ["ok.py"],
                        "processExitCode": 0,
                    },
                )
                assert ver.status_code == 200, ver.text
                assert ver.json()["verification"]["passed"] is True
                assert ver.json()["task"]["status"] == "done"
    finally:
        asyncio.run(orchestrator.shutdown())
        os.environ.pop("ATELIER_GATEWAY_TOKEN", None)


if __name__ == "__main__":
    t0 = time.perf_counter()
    _test_policy_profiles_and_containment()
    _test_budgets_and_breakers()
    asyncio.run(_test_acp_single_use_approval_and_replay_and_breaker())
    asyncio.run(_test_completion_verifier())
    _test_http_approval_and_verify_endpoints()
    print(f"[P3-03] PASS: Permission profiles, single-use approvals, breakers, and verifier passed in {time.perf_counter() - t0:.2f}s.")
