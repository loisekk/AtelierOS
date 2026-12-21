"""P1-04 sidecar auth, trust split (master vs UI WS token), body limits, and provider API tests."""

from __future__ import annotations

import os
import sys
from pathlib import Path

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

sys.path.insert(0, str(Path(__file__).resolve().parent))

import main  # noqa: E402


def test_p1_04_http_master_auth_ui_token_isolation_payload_bounds_and_ws_scope() -> None:
    os.environ["ATELIER_GATEWAY_TOKEN"] = "master-256-bit-test-secret-0001"
    os.environ["ATELIER_UI_WS_TOKEN"] = "ui-ws-scoped-token-0002"
    try:
        client = TestClient(main.app)

        # 1. Unauthorized HTTP routes must return 401
        for route in ("/health", "/api/providers/catalog", "/api/providers", "/analytics/costs"):
            assert client.get(route).status_code == 401
            assert (
                client.get(route, headers={"Authorization": "Bearer wrong-token"}).status_code
                == 401
            )
            # Scoped UI WebSocket token must NOT access HTTP master routes
            assert (
                client.get(
                    route, headers={"Authorization": "Bearer ui-ws-scoped-token-0002"}
                ).status_code
                == 401
            )

        assert (
            client.post(
                "/api/providers/sync",
                json={"providers": []},
                headers={"Authorization": "Bearer ui-ws-scoped-token-0002"},
            ).status_code
            == 401
        )

        # 2. Authorized master token accesses health, catalog, sync, and list without leaking secrets
        master_headers = {"Authorization": "Bearer master-256-bit-test-secret-0001"}
        r_health = client.get("/health", headers=master_headers)
        assert r_health.status_code == 200
        assert r_health.json()["status"] == "ok"

        r_cat = client.get("/api/providers/catalog", headers=master_headers)
        assert r_cat.status_code == 200
        assert len(r_cat.json()["providers"]) == 10

        r_sync = client.post(
            "/api/providers/sync",
            headers=master_headers,
            json={
                "providers": [
                    {
                        "id": "ollama-p1-04",
                        "provider_type": "ollama",
                        "display_name": "Ollama",
                        "secret_value": "sk-internal-test-secret-8877",
                    }
                ]
            },
        )
        assert r_sync.status_code == 200
        synced_text = r_sync.text
        assert "sk-internal-test-secret-8877" not in synced_text
        assert '"has_secret":true' in synced_text.replace(" ", "")

        # 3. Malformed payload rejected cleanly with 422
        r_bad = client.post(
            "/api/providers/sync",
            headers=master_headers,
            json={"providers": "not-a-list"},
        )
        assert r_bad.status_code == 422

        # 4. Oversized HTTP payload rejected cleanly with 413
        oversized = "a" * (main.MAX_HTTP_BODY_BYTES + 128)
        r_big = client.post(
            "/api/providers/sync",
            headers={**master_headers, "Content-Type": "application/json"},
            content=oversized.encode("utf-8"),
        )
        assert r_big.status_code == 413

        # 5. Scoped UI WS token works on /ws/cognitive without needing master token
        with client.websocket_connect(
            "/ws/cognitive", headers={"origin": "http://tauri.localhost"}
        ) as ws:
            ws.send_text('{"type":"auth","token":"ui-ws-scoped-token-0002"}')
            assert ws.receive_json() == {"type": "auth_ok"}

        # Query token still rejected
        rejected = False
        try:
            with client.websocket_connect("/ws/cognitive?token=ui-ws-scoped-token-0002"):
                pass
        except WebSocketDisconnect as exc:
            assert exc.code == 1008
            rejected = True
        assert rejected
    finally:
        os.environ.pop("ATELIER_GATEWAY_TOKEN", None)
        os.environ.pop("ATELIER_UI_WS_TOKEN", None)


if __name__ == "__main__":
    test_p1_04_http_master_auth_ui_token_isolation_payload_bounds_and_ws_scope()
    print("[PASS] P1-04 authenticated sidecar, scoped token split, and payload limits passed")
