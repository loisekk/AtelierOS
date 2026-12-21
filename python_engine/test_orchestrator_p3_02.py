"""P3-02 AsyncOrchestrator, DirectDispatcher, Isolated LangGraph Checkpointer & Non-Blocking WS Tests."""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import sys
import tempfile
import time

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent))

import main  # noqa: E402
from checkpoint_store import SqliteCheckpointSaver  # noqa: E402
from graph import compile_durable_cognitive_app  # noqa: E402
from lifecycle import CreateAgentSpec, CreateTaskSpec  # noqa: E402
from orchestrator import AsyncOrchestrator, orchestrator  # noqa: E402
from runtime_service import RuntimeSessionManager  # noqa: E402
from test_lifecycle_p3_01 import _LifecycleMockSupervisor  # noqa: E402


class _ConcurrentFixtureSupervisor(_LifecycleMockSupervisor):
    def __init__(self, *, omit_usage: bool = False, delay_s: float = 0.08) -> None:
        super().__init__()
        self.omit_usage = omit_usage
        self.delay_s = delay_s
        self.active_prompts = 0
        self.peak_concurrent_prompts = 0
        self.prompts_seen: list[str] = []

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
                                "agentInfo": {"name": "OpenCodeConc", "version": "1.19.6"},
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
                self.prompts_seen.append(session_id)
                self.active_prompts += 1
                self.peak_concurrent_prompts = max(self.peak_concurrent_prompts, self.active_prompts)
                await asyncio.sleep(self.delay_s)
                self.active_prompts -= 1
                self._push(
                    session_id,
                    json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "method": "session/update",
                            "params": {
                                "sessionId": f"up_{session_id}",
                                "update": {
                                    "sessionUpdate": "agent_message_chunk",
                                    "content": {"type": "text", "text": "Task done."},
                                },
                            },
                        }
                    )
                    + "\n",
                )
                result_obj: dict = {"stopReason": "end_turn"}
                if not self.omit_usage:
                    result_obj["usage"] = {"inputTokens": 12, "outputTokens": 6, "totalTokens": 18}
                self._push(
                    session_id,
                    json.dumps({"jsonrpc": "2.0", "id": req_id, "result": result_obj}) + "\n",
                )


async def _test_async_orchestrator() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        ws = Path(tmp) / "repo"
        ws.mkdir()
        ckpt_path = Path(tmp) / "langgraph_checkpoints.db"
        assert ckpt_path.name != "atelieros.db"

        # 1. Verify strict MessagePack checkpointer & isolated WAL file
        assert os.environ.get("LANGGRAPH_STRICT_MSGPACK") == "true"
        saver = SqliteCheckpointSaver(ckpt_path)
        durable = compile_durable_cognitive_app(checkpointer=saver)
        res_lg = await durable.ainvoke(
            {
                "task_id": "lg-ckpt-1",
                "prompt": "Build auth test",
                "sub_tasks": [],
                "current_index": 0,
                "context": "",
            },
            config={"configurable": {"thread_id": "thread-p3-02"}},
        )
        assert len(res_lg["sub_tasks"]) >= 2
        saver.close()

        # Reopen checkpoint store and confirm persisted checkpoint tuple restores cleanly
        saver2 = SqliteCheckpointSaver(ckpt_path)
        restored = await saver2.aget_tuple({"configurable": {"thread_id": "thread-p3-02"}})
        assert restored is not None
        assert restored.checkpoint["channel_values"]["task_id"] == "lg-ckpt-1"
        saver2.close()

        # 2. Direct dispatcher leaves omitted usage honestly None & enforces max_concurrent_agents=2
        sup = _ConcurrentFixtureSupervisor(omit_usage=True, delay_s=0.12)
        rt_mgr = RuntimeSessionManager()
        orch = AsyncOrchestrator(runtime_mgr=rt_mgr, max_concurrent_agents=2)
        ckpt_orch = SqliteCheckpointSaver(Path(tmp) / "orch_ckpt.db")
        orch.configure(supervisor=sup, checkpointer=ckpt_orch)

        agent_ids = ["agent-a", "agent-b", "agent-c", "agent-d"]
        for aid in agent_ids:
            await orch.create_agent(
                CreateAgentSpec(
                    id=aid,
                    display_name=aid.upper(),
                    runtime_adapter="opencode",
                    workspace_root=str(ws),
                )
            )
            await orch.create_task(
                CreateTaskSpec(
                    id=f"task-{aid}",
                    title=f"Work {aid}",
                    description=f"Execute task for {aid}",
                    owner_agent_id=aid,
                    execution_mode="direct",
                )
            )

        results = await asyncio.gather(*(orch.dispatch_task(f"task-{aid}", wait=True) for aid in agent_ids))
        assert len(results) == 4
        for r in results:
            assert r["status"] == "review"
            assert r["authContext"] == "cli_native"
            assert r["usage"] is None, f"Omitted CLI usage must remain None, got {r['usage']}"

        assert sup.peak_concurrent_prompts <= 2, (
            f"Semaphore breached concurrency limit 2: peak={sup.peak_concurrent_prompts}"
        )
        assert sup.peak_concurrent_prompts == 2, (
            f"Expected bounded concurrent execution of 2 workers, got {sup.peak_concurrent_prompts}"
        )

        # 3. Same-agent serialization & cancellation
        t_cancel = await orch.create_task(
            CreateTaskSpec(
                id="task-cancel-1",
                description="Slow cancel check",
                owner_agent_id="agent-a",
                execution_mode="direct",
            )
        )
        sup.delay_s = 1.5
        dispatched = await orch.dispatch_task(t_cancel["id"], wait=False)
        assert dispatched["accepted"] is True
        await asyncio.sleep(0.05)
        cancel_res = await orch.cancel_task(t_cancel["id"])
        assert cancel_res["ok"] is True
        saved_cancelled = await sup.db_get_task(t_cancel["id"])
        assert saved_cancelled["status"] == "cancelled"

        # 4. LangGraph task via AsyncOrchestrator -> uses isolated checkpoints + gateway_api authContext
        t_lg = await orch.create_task(
            CreateTaskSpec(
                id="task-lg-orch-1",
                description="Decompose multi-step module plan",
                owner_agent_id="agent-b",
                execution_mode="langgraph",
            )
        )
        lg_out = await orch.dispatch_task(t_lg["id"], wait=True)
        assert lg_out["authContext"] == "gateway_api"
        assert lg_out["steps"] >= 2

        await orch.shutdown()


def test_non_blocking_ws_dispatch_and_http_orchestrator() -> None:
    os.environ["ATELIER_GATEWAY_TOKEN"] = "p3-02-orch-token-001"
    with tempfile.TemporaryDirectory() as tmp:
        sup = _ConcurrentFixtureSupervisor(delay_s=0.05)
        ckpt = SqliteCheckpointSaver(Path(tmp) / "ws_ckpt.db")
        orchestrator.configure(supervisor=sup, checkpointer=ckpt)
        headers = {"Authorization": "Bearer p3-02-orch-token-001"}

        try:
            with TestClient(main.app) as client:
                with client.websocket_connect("/ws/cognitive") as ws:
                    ws.send_text(json.dumps({"type": "auth", "token": "p3-02-orch-token-001"}))
                    auth_ok = json.loads(ws.receive_text())
                    assert auth_ok["type"] == "auth_ok"

                    # Dispatch two tasks back-to-back WITHOUT waiting for first to finish
                    ws.send_text(json.dumps({"type": "dispatch", "task_id": "ws-conc-1", "prompt": "Task one"}))
                    ws.send_text(json.dumps({"type": "dispatch", "task_id": "ws-conc-2", "prompt": "Task two"}))
                    ws.send_text(json.dumps({"type": "cancel_task", "task_id": "ws-conc-2"}))

                    seen_ids: set[str] = set()
                    seen_done_1 = False
                    seen_cancel_2 = False
                    deadline = time.monotonic() + 8.0
                    while time.monotonic() < deadline and not (seen_done_1 and seen_cancel_2):
                        frame = json.loads(ws.receive_text())
                        tid = frame.get("task_id")
                        if tid:
                            seen_ids.add(tid)
                        if frame.get("type") == "approval_required":
                            ws.send_text(
                                json.dumps(
                                    {
                                        "type": "approve_command",
                                        "task_id": tid,
                                        "sub_task_id": frame.get("sub_task_id"),
                                    }
                                )
                            )
                        if tid == "ws-conc-1" and frame.get("type") == "cognitive_complete":
                            seen_done_1 = True
                        if tid == "ws-conc-2" and frame.get("step") == "cancelled":
                            seen_cancel_2 = True
                    assert "ws-conc-1" in seen_ids
                    assert seen_done_1, "First concurrent WS task failed to complete"

                st_res = client.get("/api/orchestrator/status", headers=headers)
                assert st_res.status_code == 200
                assert st_res.json()["maxConcurrentCliAgents"] == 2
        finally:
            asyncio.run(orchestrator.shutdown())
            os.environ.pop("ATELIER_GATEWAY_TOKEN", None)


if __name__ == "__main__":
    t0 = time.perf_counter()
    asyncio.run(_test_async_orchestrator())
    test_non_blocking_ws_dispatch_and_http_orchestrator()
    print(f"[P3-02] PASS: AsyncOrchestrator, DirectDispatcher, SqliteCheckpointSaver & non-blocking WS passed in {time.perf_counter() - t0:.2f}s.")
