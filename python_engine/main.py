import asyncio
import hmac
import json
import os
import re
import secrets
import shlex
import sys
import time
from typing import Any, AsyncGenerator, Dict, cast

for _stream in (sys.stdout, sys.stderr):
    _reconfigure = getattr(_stream, "reconfigure", None)
    if callable(_reconfigure) and getattr(_stream, "encoding", "").lower() != "utf-8":
        _reconfigure(encoding="utf-8", errors="replace")
import docker
from fastapi import FastAPI, Header, HTTPException, WebSocket, WebSocketDisconnect
from graph import cognitive_app, TaskState
from router import cost_tracker
from fastmcp import FastMCP 


# Optional .env loading (python-dotenv) — API keys live in python_engine/.env
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

app = FastAPI()
mcp = FastMCP()

# Initialize Docker Client for Micro-VM Sandboxing
try:
    docker_client = docker.from_env()
    print("✅ Docker SDK initialized for Micro-VM Sandboxing.")
except Exception as e:
    print(f"⚠️ Docker SDK failed to initialize: {e}")
    docker_client = None

# Session/Gateway bearer authentication, TTL expiry, and strict origin allowlist
_EPHEMERAL_GATEWAY_TOKEN = secrets.token_urlsafe(32)
_EPHEMERAL_ISSUED_AT = time.monotonic()
DEFAULT_TOKEN_TTL_SECONDS = 28_800.0
AUTH_HANDSHAKE_TIMEOUT_SECONDS = 5.0
ALLOWED_WS_ORIGIN_RE = re.compile(
    r"^(https?://(127\.0\.0\.1|localhost):(5173|4173|1420)|tauri://localhost|https?://tauri\.localhost)$",
    re.IGNORECASE,
)


def rotate_ephemeral_gateway_token() -> str:
    global _EPHEMERAL_GATEWAY_TOKEN, _EPHEMERAL_ISSUED_AT
    _EPHEMERAL_GATEWAY_TOKEN = secrets.token_urlsafe(32)
    _EPHEMERAL_ISSUED_AT = time.monotonic()
    return _EPHEMERAL_GATEWAY_TOKEN


def get_expected_gateway_token() -> str | None:
    env_tok = os.environ.get("ATELIER_GATEWAY_TOKEN", "").strip()
    if env_tok:
        return env_tok
    try:
        ttl_s = float(os.environ.get("ATELIER_GATEWAY_TOKEN_TTL_SECONDS", str(DEFAULT_TOKEN_TTL_SECONDS)))
    except ValueError:
        ttl_s = DEFAULT_TOKEN_TTL_SECONDS
    if ttl_s <= 0 or (time.monotonic() - _EPHEMERAL_ISSUED_AT) > ttl_s:
        return None
    return _EPHEMERAL_GATEWAY_TOKEN


def is_valid_gateway_token(candidate: str | None) -> bool:
    expected = get_expected_gateway_token()
    if not candidate or not expected:
        return False
    return hmac.compare_digest(candidate.strip(), expected)


def is_allowed_ws_origin(origin: str | None) -> bool:
    # Missing Origin is only permitted for non-browser clients (CLI / TestClient) authenticating via header/frame.
    if origin is None or origin.strip() == "":
        return True
    cleaned = origin.strip()
    if cleaned.lower() == "null":
        return False
    extra = os.environ.get("ATELIER_ALLOWED_WS_ORIGINS", "")
    if extra:
        allowed_extras = {x.strip().lower() for x in extra.split(",") if x.strip()}
        if cleaned.lower() in allowed_extras:
            return True
    return bool(ALLOWED_WS_ORIGIN_RE.match(cleaned))


# Sandbox command allowlist & hardened Docker container parameters
SANDBOX_IMAGE = os.environ.get("ATELIER_SANDBOX_IMAGE", "alpine:3.21")
SANDBOX_ALLOWED_BINARIES = frozenset({"echo", "ls", "cat", "pwd", "wc", "head", "tail"})
SANDBOX_FORBIDDEN_META_RE = re.compile(r"[;&|`$><\r\n]")
SANDBOX_TIMEOUT_SECONDS = 15
MAX_WS_MESSAGE_BYTES = 65_536


def parse_safe_sandbox_argv(command: str) -> list[str]:
    """Validate and split a sandbox command using a strict binary allowlist (fail-closed)."""
    if not isinstance(command, str) or not command.strip():
        raise ValueError("Empty sandbox command")
    if SANDBOX_FORBIDDEN_META_RE.search(command):
        raise ValueError("Shell metacharacters are forbidden in sandbox commands")
    try:
        argv = shlex.split(command)
    except ValueError as exc:
        raise ValueError(f"Malformed command syntax: {exc}") from exc
    if not argv:
        raise ValueError("Empty parsed argv")
    binary = argv[0]
    if "/" in binary or "\\" in binary or binary not in SANDBOX_ALLOWED_BINARIES:
        raise ValueError(f"Command binary '{binary}' is not allowed in the sandbox")
    return argv


def is_dangerous(command: str) -> bool:
    """Fail-closed gate: any command outside the safe allowlist requires HITL / blocks."""
    try:
        parse_safe_sandbox_argv(command)
        return False
    except ValueError:
        return True


def build_sandbox_container_kwargs(argv: list[str]) -> Dict[str, Any]:
    return {
        "image": SANDBOX_IMAGE,
        "entrypoint": [],
        "command": argv,
        "detach": True,
        "network_disabled": True,
        "read_only": True,
        "tmpfs": {"/tmp": "rw,noexec,nosuid,size=64m"},
        "cap_drop": ["ALL"],
        "security_opt": ["no-new-privileges:true"],
        "mem_limit": "128m",
        "memswap_limit": "128m",
        "pids_limit": 64,
        "user": "65534:65534",
    }


def run_in_sandbox(command: str) -> str:
    """Executes an allowlisted command inside an isolated, read-only Docker container."""
    try:
        argv = parse_safe_sandbox_argv(command)
    except ValueError as exc:
        return f"Sandbox Policy Error: {exc}"
    if not docker_client:
        return "Error: Docker engine not available."
    container = None
    try:
        container = docker_client.containers.run(**build_sandbox_container_kwargs(argv))
        container.wait(timeout=SANDBOX_TIMEOUT_SECONDS)
        output = container.logs(stdout=True, stderr=True)
        return output.decode("utf-8", errors="replace").strip()
    except Exception as e:
        err_msg = str(e)
        stderr = getattr(e, "stderr", None)
        if stderr:
            err_msg = stderr.decode("utf-8", errors="replace").strip() if isinstance(stderr, bytes) else str(stderr)
        return f"Execution Error: {err_msg}"
    finally:
        if container is not None:
            try:
                container.remove(force=True)
            except Exception:
                pass


# ==========================================
# OUTBOX — one sender task per socket.
# All sends are queued; send_text is never called concurrently.
# ==========================================

class Connection:
    def __init__(self, websocket: WebSocket) -> None:
        self.websocket = websocket
        self.outbox: "asyncio.Queue[str]" = asyncio.Queue()
        self.active_tasks = set()  # task_ids dispatched from this socket

    def send(self, payload: Dict[str, Any]) -> None:
        """Queue a frame — fire-and-forget, safe from listener callbacks."""
        self.outbox.put_nowait(json.dumps(payload))

    async def run_sender(self) -> None:
        while True:
            message = await self.outbox.get()
            await self.websocket.send_text(message)


def _event_state(event: Any) -> Dict[str, Any]:
    """Normalize an astream event to the graph state dict.
    Handles stream_mode='updates' ({node: state}) and 'values' (state)."""
    if isinstance(event, dict) and "sub_tasks" not in event:
        for value in event.values():
            if isinstance(value, dict):
                return value
    return event


async def run_task(connection: Connection, task_id: str, prompt: str) -> None:
    """Runs the cognitive graph incrementally (astream) so agents work
    BETWEEN the working/completed frames and cost updates tick live."""
    websocket = connection.websocket
    initial_state: TaskState = {
        "task_id": task_id,
        "prompt": prompt,
        "sub_tasks": [],
        "current_index": 0,
        "context": ""
    }

    connection.send({
        "type": "cognitive_step",
        "task_id": task_id,
        "step": "decompose",
        "message": f"CEO Brain analyzing prompt: {prompt}"
    })
    await asyncio.sleep(1)

    # LangGraph types astream() as a read-only AsyncIterator, but the runtime
    # object is a full AsyncGenerator. Downcast ONCE here — aclose() is then
    # type-safe everywhere below.
    stream = cast(
        AsyncGenerator[Dict[str, Any], None],
        cognitive_app.astream(initial_state, stream_mode="updates"),
    )
    try:
        # First event = decompose node output (the scored DAG)
        state = _event_state(await stream.__anext__())
        sub_tasks = state["sub_tasks"]

        for sub_task in sub_tasks:
            connection.send({
                "type": "cognitive_step",
                "task_id": task_id,
                "step": "execute",
                "sub_task_id": sub_task["id"],
                "role": sub_task["role"],
                "message": sub_task["task"],
                "status": "working"
            })

            # The agent works the step inside the graph NOW —
            # routed LLM, live cost_update frames, memory writes.
            state = _event_state(await stream.__anext__())

            # --- HITL command theater (preserved) ---
            # Simulate the AI deciding what command to run based on the sub-task
            # If the task is QA, let's pretend it wants to run a cleanup script (dangerous)
            if sub_task["role"] == "QA":
                proposed_command = "rm -rf /tmp/test_cache"
            else:
                safe_summary = f"Executing {sub_task['task']}"
                proposed_command = f"echo {shlex.quote(safe_summary)}"

            if is_dangerous(proposed_command):
                connection.send({
                    "type": "approval_required",
                    "task_id": task_id,
                    "sub_task_id": sub_task["id"],
                    "command": proposed_command,
                    "message": f"Agent {sub_task['role']} wants to run a restricted command."
                })

                # Block and wait for CEO decision
                ceo_response = await websocket.receive_text()
                try:
                    ceo_msg = json.loads(ceo_response[:MAX_WS_MESSAGE_BYTES])
                except (json.JSONDecodeError, ValueError):
                    ceo_msg = {}

                if ceo_msg.get("type") == "approve_command":
                    connection.send({
                        "type": "terminal_log", "task_id": task_id, "agent_id": sub_task["id"],
                        "log": "✅ CEO Approved. Executing in Micro-VM..."
                    })
                    log_output = await asyncio.to_thread(run_in_sandbox, proposed_command)
                    connection.send({
                        "type": "terminal_log", "task_id": task_id, "agent_id": sub_task["id"],
                        "log": f"$ {proposed_command}\n{log_output}"
                    })
                else:
                    connection.send({
                        "type": "terminal_log", "task_id": task_id, "agent_id": sub_task["id"],
                        "log": "🛑 CEO DENIED command. Skipping execution."
                    })
            else:
                # Safe command: Auto-execute in Docker
                connection.send({
                    "type": "terminal_log", "task_id": task_id, "agent_id": sub_task["id"],
                    "log": "Executing in Micro-VM..."
                })
                log_output = await asyncio.to_thread(run_in_sandbox, proposed_command)
                connection.send({
                    "type": "terminal_log", "task_id": task_id, "agent_id": sub_task["id"],
                    "log": f"$ {proposed_command}\n{log_output}"
                })

            await asyncio.sleep(1)  # Brief pause before marking complete

            connection.send({
                "type": "cognitive_step",
                "task_id": task_id,
                "step": "execute",
                "sub_task_id": sub_task["id"],
                "role": sub_task["role"],
                "message": sub_task["task"],
                "status": "completed",
                # Phase 12 extras (older clients can ignore):
                "model": sub_task.get("model"),
                "model_tier": sub_task.get("model_tier"),
                "cost_usd": sub_task.get("cost_usd"),
                "result": sub_task.get("result")
            })

        connection.send({
            "type": "cognitive_complete",
            "task_id": task_id,
            "message": "DAG Execution Complete."
        })
    finally:
        await stream.aclose()
        connection.active_tasks.discard(task_id)


@app.websocket("/ws/cognitive")
async def websocket_endpoint(websocket: WebSocket):
    if websocket.query_params.get("token") is not None:
        await websocket.close(code=1008, reason="Query parameter tokens are forbidden")
        return

    origin = websocket.headers.get("origin")
    if not is_allowed_ws_origin(origin):
        await websocket.close(code=1008, reason="Forbidden origin")
        return

    auth_header = websocket.headers.get("authorization", "")
    header_token = (
        auth_header[7:].strip()
        if auth_header.lower().startswith("bearer ")
        else websocket.headers.get("x-atelier-token")
    )
    preauthenticated = is_valid_gateway_token(header_token)
    if header_token is not None and not preauthenticated:
        await websocket.close(code=1008, reason="Unauthorized")
        return

    await websocket.accept()
    if not preauthenticated:
        try:
            raw_auth = await asyncio.wait_for(websocket.receive_text(), timeout=AUTH_HANDSHAKE_TIMEOUT_SECONDS)
            if len(raw_auth.encode("utf-8", errors="ignore")) > MAX_WS_MESSAGE_BYTES:
                await websocket.close(code=1008, reason="Unauthorized")
                return
            auth_msg = json.loads(raw_auth)
        except (asyncio.TimeoutError, json.JSONDecodeError, ValueError, WebSocketDisconnect):
            try:
                await websocket.close(code=1008, reason="Unauthorized")
            except Exception:
                pass
            return
        if not isinstance(auth_msg, dict) or auth_msg.get("type") != "auth" or not is_valid_gateway_token(
            auth_msg.get("token") if isinstance(auth_msg.get("token"), str) else None
        ):
            await websocket.close(code=1008, reason="Unauthorized")
            return
        await websocket.send_text(json.dumps({"type": "auth_ok"}))

    print("✅ React Client connected to Python Cognitive Engine")

    connection = Connection(websocket)
    sender_task = asyncio.create_task(connection.run_sender())

    # Phase 12: live cost frames for any task this connection dispatched
    def on_cost(record, task_totals):
        if record.task_id in connection.active_tasks:
            connection.send({
                "type": "cost_update",
                "task_id": record.task_id,
                "data": {**record.to_dict(), "task_totals": task_totals}
            })

    unsubscribe = cost_tracker.subscribe(on_cost)

    try:
        while True:
            data = await websocket.receive_text()
            if len(data.encode("utf-8", errors="ignore")) > MAX_WS_MESSAGE_BYTES:
                continue
            try:
                msg = json.loads(data)
            except (json.JSONDecodeError, ValueError):
                continue  # malformed frame no longer kills the socket
            if not isinstance(msg, dict):
                continue

            if msg.get("type") == "dispatch":
                prompt = msg.get("prompt", "Build a system")
                task_id = msg.get("task_id")
                if not isinstance(task_id, str) or not task_id.strip() or len(task_id) > 128:
                    continue
                if not isinstance(prompt, str):
                    prompt = str(prompt)
                connection.active_tasks.add(task_id)
                try:
                    await run_task(connection, task_id, prompt)
                except Exception as exc:
                    # Engine failure no longer kills the socket
                    connection.send({
                        "type": "cognitive_step",
                        "task_id": task_id,
                        "step": "error",
                        "message": f"Engine error: {exc}"
                    })
                    connection.active_tasks.discard(task_id)

    except WebSocketDisconnect:
        print("Client disconnected")
    finally:
        unsubscribe()
        sender_task.cancel()
        try:
            await sender_task
        except asyncio.CancelledError:
            pass
        except Exception:
            pass  # sender already died with the socket — no stray traceback


@app.get("/analytics/costs")
async def analytics_costs(
    authorization: str | None = Header(default=None),
    x_atelier_token: str | None = Header(default=None),
):
    """Phase 12: cumulative spend per task (USD), by tier and model."""
    bearer = authorization[7:].strip() if authorization and authorization.lower().startswith("bearer ") else None
    if not is_valid_gateway_token(bearer or x_atelier_token):
        raise HTTPException(status_code=401, detail="Unauthorized")
    tasks = cost_tracker.all_totals()
    total = sum(task["cost_usd"] for task in tasks.values())
    return {"total_cost_usd": round(total, 6), "tasks": tasks}