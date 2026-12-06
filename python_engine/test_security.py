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
    # 1. Verify ephemeral token TTL expiry fails closed when expired and recovers on rotation
    os.environ.pop("ATELIER_GATEWAY_TOKEN", None)
    ephem = main.rotate_ephemeral_gateway_token()
    assert main.is_valid_gateway_token(ephem)
    os.environ["ATELIER_GATEWAY_TOKEN_TTL_SECONDS"] = "0"
    try:
        assert not main.is_valid_gateway_token(ephem), "Expired ephemeral token must be rejected"
    finally:
        os.environ.pop("ATELIER_GATEWAY_TOKEN_TTL_SECONDS", None)
        main.rotate_ephemeral_gateway_token()

    os.environ["ATELIER_GATEWAY_TOKEN"] = "stage6-secret-token"
    try:
        client = TestClient(main.app)

        # HTTP auth enforcement
        assert client.get("/analytics/costs").status_code == 401
        assert client.get("/analytics/costs", headers={"Authorization": "Bearer wrong"}).status_code == 401
        r_ok = client.get("/analytics/costs", headers={"Authorization": "Bearer stage6-secret-token"})
        assert r_ok.status_code == 200
        assert "total_cost_usd" in r_ok.json()

        # Query string ?token= must always be rejected (prevents URL/log leakage)
        rejected_query = False
        try:
            with client.websocket_connect("/ws/cognitive?token=stage6-secret-token"):
                pass
        except WebSocketDisconnect as exc:
            assert exc.code == 1008
            rejected_query = True
        assert rejected_query, "Query-string ?token= must be rejected"

        # Foreign Origin and arbitrary unallowlisted localhost port Origin must both be rejected
        for bad_origin in ("https://evil.example", "http://127.0.0.1:9999", "null"):
            rejected_origin = False
            try:
                with client.websocket_connect(
                    "/ws/cognitive",
                    headers={"origin": bad_origin, "Authorization": "Bearer stage6-secret-token"},
                ):
                    pass
            except WebSocketDisconnect as exc:
                assert exc.code == 1008
                rejected_origin = True
            assert rejected_origin, f"Origin {bad_origin} must be rejected"

        # Invalid first-frame auth closes with 1008
        rejected_bad_frame = False
        with client.websocket_connect("/ws/cognitive", headers={"origin": "http://tauri.localhost"}) as ws:
            ws.send_text('{"type":"auth","token":"wrong"}')
            try:
                ws.receive_text()
            except WebSocketDisconnect as exc:
                assert exc.code == 1008
                rejected_bad_frame = True
        assert rejected_bad_frame

        # Authorized Tauri Origin using token-free URL + first-frame JSON auth succeeds cleanly
        with client.websocket_connect("/ws/cognitive", headers={"origin": "http://tauri.localhost"}) as ws:
            ws.send_text('{"type":"auth","token":"stage6-secret-token"}')
            ack = ws.receive_json()
            assert ack == {"type": "auth_ok"}
            ws.send_text("not-json")
    finally:
        os.environ.pop("ATELIER_GATEWAY_TOKEN", None)


if __name__ == "__main__":
    test_neo4j_no_hardcoded_default_password()
    test_sandbox_allowlist_and_docker_hardening()
    test_analytics_and_websocket_auth_and_origin()
    print("[PASS] Stage 6 python_engine security tests passed (3/3)")
