"""Security regression tests for python_engine (Stage 6 hardening)."""

import os
import sys
from pathlib import Path

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

# Ensure python_engine directory is importable regardless of cwd
sys.path.insert(0, str(Path(__file__).resolve().parent))

import graph  # noqa: E402
import main  # noqa: E402


def test_neo4j_no_hardcoded_default_password() -> None:
    if not os.environ.get("NEO4J_PASSWORD"):
        assert graph.neo4j_driver is None, "NEO4J_PASSWORD unset must keep neo4j_driver disabled"
    # Calling save_to_graph_memory must not crash when driver is disabled
    graph.save_to_graph_memory("t1", "st1", "QA", "Verify tests")


def test_sandbox_allowlist_and_docker_hardening() -> None:
    assert main.parse_safe_sandbox_argv("echo 'hello world'") == ["echo", "hello world"]
    assert main.parse_safe_sandbox_argv("ls -la /tmp") == ["ls", "-la", "/tmp"]

    for unsafe in [
        "",
        "rm -rf /tmp/test_cache",
        "echo hi && ls",
        "echo hi; id",
        "ls | cat",
        "echo $(whoami)",
        "/bin/sh -c id",
        "chmod 777 /tmp/a",
    ]:
        assert main.is_dangerous(unsafe), f"Expected dangerous/rejected: {unsafe}"
        msg = main.run_in_sandbox(unsafe)
        assert msg.startswith("Sandbox Policy Error:"), f"Expected fail-closed policy error for {unsafe}, got {msg}"

    kwargs = main.build_sandbox_container_kwargs(["echo", "ok"])
    assert kwargs["network_disabled"] is True
    assert kwargs["read_only"] is True
    assert kwargs["cap_drop"] == ["ALL"]
    assert "no-new-privileges:true" in kwargs["security_opt"]
    assert kwargs["user"] == "65534:65534"
    assert kwargs["pids_limit"] == 64
    assert kwargs["entrypoint"] == []


def test_analytics_and_websocket_auth_and_origin() -> None:
    os.environ["ATELIER_GATEWAY_TOKEN"] = "stage6-secret-token"
    try:
        client = TestClient(main.app)

        # HTTP auth enforcement
        r_unauth = client.get("/analytics/costs")
        assert r_unauth.status_code == 401
        r_bad = client.get("/analytics/costs", headers={"Authorization": "Bearer wrong"})
        assert r_bad.status_code == 401
        r_ok = client.get("/analytics/costs", headers={"Authorization": "Bearer stage6-secret-token"})
        assert r_ok.status_code == 200
        assert "total_cost_usd" in r_ok.json()

        # WebSocket rejects missing / wrong token and disallowed Origin
        rejected_no_token = False
        try:
            with client.websocket_connect("/ws/cognitive"):
                pass
        except WebSocketDisconnect as exc:
            assert exc.code == 1008
            rejected_no_token = True
        assert rejected_no_token

        rejected_origin = False
        try:
            with client.websocket_connect(
                "/ws/cognitive?token=stage6-secret-token",
                headers={"origin": "https://evil.example"},
            ):
                pass
        except WebSocketDisconnect as exc:
            assert exc.code == 1008
            rejected_origin = True
        assert rejected_origin

        # Authorized Tauri Origin succeeds
        with client.websocket_connect(
            "/ws/cognitive?token=stage6-secret-token",
            headers={"origin": "http://tauri.localhost"},
        ) as ws:
            ws.send_text("not-json")
    finally:
        os.environ.pop("ATELIER_GATEWAY_TOKEN", None)


if __name__ == "__main__":
    test_neo4j_no_hardcoded_default_password()
    test_sandbox_allowlist_and_docker_hardening()
    test_analytics_and_websocket_auth_and_origin()
    print("✓ Stage 6 python_engine security tests passed (3/3)")
