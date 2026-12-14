import asyncio
import hmac
import json
import os
import re
import secrets
import shlex
import sys
import time
from typing import TYPE_CHECKING, Any, AsyncGenerator, Dict, cast

for _stream in (sys.stdout, sys.stderr):
    _reconfigure = getattr(_stream, "reconfigure", None)
    if callable(_reconfigure) and getattr(_stream, "encoding", "").lower() != "utf-8":
        _reconfigure(encoding="utf-8", errors="replace")
from contextlib import asynccontextmanager
from fastapi import Depends, FastAPI, Header, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from gateway_types import (
    PROVIDER_CATALOG,
    GatewayCompletionRequest,
    GatewayErrorCategory,
    GatewayProviderConfig,
    ModelEntry,
    RoutingPolicy,
    BudgetPolicy,
    redact_secrets,
)
from provider_service import GatewayExecutionError
from router import cost_tracker, provider_gateway, provider_registry

if TYPE_CHECKING:
    from graph import TaskState 


# Optional .env loading (python-dotenv) — API keys live in python_engine/.env
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

@asynccontextmanager
async def _app_lifespan(_app: FastAPI):
    try:
        yield
    finally:
        if "runtime_service" in sys.modules:
            from runtime_service import runtime_manager

            await runtime_manager.shutdown()
        if "orchestrator" in sys.modules:
            from orchestrator import orchestrator

            await orchestrator.shutdown()


app = FastAPI(lifespan=_app_lifespan)

_docker_client: Any = None
_docker_checked = False


def get_docker_client() -> Any:
    """Lazy Docker client initializer so desktop sidecar never hits Docker on startup."""
    global _docker_client, _docker_checked
    if not _docker_checked:
        _docker_checked = True
        try:
            import docker

            _docker_client = docker.from_env()
        except Exception as e:
            print(f"⚠️ Docker SDK disabled: {e}")
            _docker_client = None
    return _docker_client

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


def is_valid_ui_ws_token(candidate: str | None) -> bool:
    """Allow either master token (CLI/tests) or scoped ATELIER_UI_WS_TOKEN on UI WS frames."""
    if is_valid_gateway_token(candidate):
        return True
    ui_tok = os.environ.get("ATELIER_UI_WS_TOKEN", "").strip()
    if not candidate or not ui_tok:
        return False
    return hmac.compare_digest(candidate.strip(), ui_tok)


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
MAX_HTTP_BODY_BYTES = 1_048_576


@app.middleware("http")
async def enforce_http_body_limit(request: Request, call_next: Any) -> Any:
    raw_len = request.headers.get("content-length")
    if raw_len is not None:
        try:
            if int(raw_len) > MAX_HTTP_BODY_BYTES:
                return JSONResponse(status_code=413, content={"detail": "Payload too large"})
        except ValueError:
            return JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header"})
    body = await request.body()
    if len(body) > MAX_HTTP_BODY_BYTES:
        return JSONResponse(status_code=413, content={"detail": "Payload too large"})
    return await call_next(request)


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
    client = get_docker_client()
    if not client:
        return "Error: Docker engine not available."
    container = None
    try:
        container = client.containers.run(**build_sandbox_container_kwargs(argv))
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
        self.running_handles: Dict[str, asyncio.Task[None]] = {}
        self.approval_waiters: Dict[str, asyncio.Future[Dict[str, Any]]] = {}

    def send(self, payload: Dict[str, Any]) -> None:
        """Queue a frame — fire-and-forget, safe from listener callbacks."""
        self.outbox.put_nowait(json.dumps(payload))

    def create_approval_future(self, key: str) -> asyncio.Future[Dict[str, Any]]:
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[Dict[str, Any]] = loop.create_future()
        self.approval_waiters[key] = fut
        return fut

    def resolve_approval_future(self, key: str, decision_msg: Dict[str, Any]) -> bool:
        fut = self.approval_waiters.pop(key, None)
        if fut is not None and not fut.done():
            fut.set_result(decision_msg)
            return True
        # Fallback: resolve oldest pending approval waiter for matching task_id if key omitted sub_task_id
        task_prefix = key.split(":", 1)[0]
        for candidate_key in list(self.approval_waiters.keys()):
            if candidate_key.startswith(f"{task_prefix}:"):
                cfut = self.approval_waiters.pop(candidate_key)
                if not cfut.done():
                    cfut.set_result(decision_msg)
                    return True
        return False

    async def wait_for_approval(self, key: str, timeout_s: float = 120.0) -> Dict[str, Any]:
        fut = self.create_approval_future(key)
        try:
            return await asyncio.wait_for(fut, timeout=timeout_s)
        except asyncio.TimeoutError:
            self.approval_waiters.pop(key, None)
            return {"type": "deny_command", "reason": "timeout"}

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
    from graph import TaskState, cognitive_app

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
                wait_key = f"{task_id}:{sub_task['id']}"
                waiter = connection.create_approval_future(wait_key)
                connection.send({
                    "type": "approval_required",
                    "task_id": task_id,
                    "sub_task_id": sub_task["id"],
                    "command": proposed_command,
                    "message": f"Agent {sub_task['role']} wants to run a restricted command."
                })

                # Non-blocking wait via Future resolved by main WS receive loop (prevents WS deadlock)
                try:
                    ceo_msg = await asyncio.wait_for(waiter, timeout=120.0)
                except asyncio.TimeoutError:
                    connection.approval_waiters.pop(wait_key, None)
                    ceo_msg = {"type": "deny_command"}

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
    preauthenticated = is_valid_ui_ws_token(header_token)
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
        if not isinstance(auth_msg, dict) or auth_msg.get("type") != "auth" or not is_valid_ui_ws_token(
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
                if task_id in connection.running_handles and not connection.running_handles[task_id].done():
                    continue
                connection.active_tasks.add(task_id)

                async def _ws_run_wrapper(tid: str = task_id, p_text: str = prompt) -> None:
                    try:
                        await run_task(connection, tid, p_text)
                    except asyncio.CancelledError:
                        connection.send({
                            "type": "cognitive_step",
                            "task_id": tid,
                            "step": "cancelled",
                            "message": "Task cancelled.",
                        })
                    except Exception as exc:
                        connection.send({
                            "type": "cognitive_step",
                            "task_id": tid,
                            "step": "error",
                            "message": f"Engine error: {exc}",
                        })
                    finally:
                        connection.active_tasks.discard(tid)
                        connection.running_handles.pop(tid, None)

                connection.running_handles[task_id] = asyncio.create_task(
                    _ws_run_wrapper(), name=f"ws-task-{task_id}"
                )
            elif msg.get("type") in ("approve_command", "deny_command", "approval_decision"):
                tid = str(msg.get("task_id") or "")
                sub_id = str(msg.get("sub_task_id") or "")
                key = f"{tid}:{sub_id}" if sub_id else tid
                connection.resolve_approval_future(key, msg)
                approval_id = msg.get("approval_id") or msg.get("approvalId")
                if isinstance(approval_id, str) and approval_id.strip():
                    raw_dec = str(msg.get("decision") or "").lower()
                    if msg.get("type") == "approve_command" or raw_dec in ("approve", "approved"):
                        dec: Any = "approved"
                    else:
                        dec = "denied"
                    expected_digest = msg.get("expectedActionDigest") or msg.get("actionDigest")
                    decided_by = str(msg.get("decidedBy") or "ws_operator")

                    async def _resolve_persistent_approval(
                        aid: str = approval_id.strip(),
                        decision_val: Any = dec,
                        by_val: str = decided_by,
                        digest_val: Any = expected_digest,
                    ) -> None:
                        try:
                            await _approval_gate().decide_approval(
                                approval_id=aid,
                                decision=decision_val,
                                decided_by=by_val,
                                expected_action_digest=str(digest_val) if digest_val else None,
                            )
                        except Exception:
                            pass

                    asyncio.create_task(_resolve_persistent_approval())
            elif msg.get("type") == "cancel_task":
                tid = str(msg.get("task_id") or "")
                handle = connection.running_handles.get(tid)
                if handle is not None and not handle.done():
                    handle.cancel()

    except WebSocketDisconnect:
        print("Client disconnected")
    finally:
        for h in list(connection.running_handles.values()):
            if not h.done():
                h.cancel()
        for fut in list(connection.approval_waiters.values()):
            if not fut.done():
                fut.cancel()
        unsubscribe()
        sender_task.cancel()
        try:
            await sender_task
        except asyncio.CancelledError:
            pass
        except Exception:
            pass  # sender already died with the socket — no stray traceback


def require_master_auth(
    authorization: str | None = Header(default=None),
    x_atelier_token: str | None = Header(default=None),
) -> None:
    bearer = authorization[7:].strip() if authorization and authorization.lower().startswith("bearer ") else None
    if not is_valid_gateway_token(bearer or x_atelier_token):
        raise HTTPException(status_code=401, detail="Unauthorized")


class ProviderSyncItem(BaseModel):
    id: str
    provider_type: str
    display_name: str
    endpoint_url: str | None = None
    secret_ref: str | None = None
    models: list[ModelEntry] = Field(default_factory=list)
    default_model: str | None = None
    routing_policy: RoutingPolicy = Field(default_factory=RoutingPolicy)
    budget_policy: BudgetPolicy = Field(default_factory=BudgetPolicy)
    health_state: str = "untested"
    last_checked_at: str | None = None
    enabled: bool = True
    secret_value: str | None = None


class ProviderSyncPayload(BaseModel):
    providers: list[ProviderSyncItem] = Field(default_factory=list)


class ProviderActionPayload(BaseModel):
    provider: ProviderSyncItem | None = None
    secret_value: str | None = None
    timeout_s: float = Field(default=15.0, ge=1.0, le=120.0)


class ProviderCompletionPayload(BaseModel):
    request: GatewayCompletionRequest
    provider: ProviderSyncItem | None = None
    secret_value: str | None = None


def _sync_single_item(item: ProviderSyncItem, secret_override: str | None = None) -> GatewayProviderConfig:
    cfg = GatewayProviderConfig(
        id=item.id,
        provider_type=cast(Any, item.provider_type),
        display_name=item.display_name,
        endpoint_url=item.endpoint_url,
        secret_ref=item.secret_ref,
        models=item.models,
        default_model=item.default_model,
        routing_policy=item.routing_policy,
        budget_policy=item.budget_policy,
        health_state=cast(Any, item.health_state),
        last_checked_at=item.last_checked_at,
        enabled=item.enabled,
    )
    eff_secret = secret_override if secret_override is not None else item.secret_value
    return provider_registry.register_provider(cfg, secret=eff_secret)


@app.get("/health", dependencies=[Depends(require_master_auth)])
async def health_check() -> dict[str, Any]:
    return {
        "status": "ok",
        "gateway": "ready",
        "providers_count": len(provider_registry.list_providers()),
    }


@app.get("/api/providers/catalog", dependencies=[Depends(require_master_auth)])
async def api_provider_catalog() -> dict[str, Any]:
    return {"providers": [desc.model_dump() for desc in PROVIDER_CATALOG.values()]}


@app.get("/api/providers", dependencies=[Depends(require_master_auth)])
async def api_list_providers() -> dict[str, Any]:
    return {"providers": [p.model_dump() for p in provider_registry.list_providers()]}


@app.post("/api/providers/sync", dependencies=[Depends(require_master_auth)])
async def api_sync_providers(payload: ProviderSyncPayload) -> dict[str, Any]:
    synced = [_sync_single_item(item).model_dump() for item in payload.providers]
    return {"synced": len(synced), "providers": synced}


@app.post("/api/providers/{provider_id}/test", dependencies=[Depends(require_master_auth)])
async def api_test_provider(
    provider_id: str,
    body: ProviderActionPayload | None = None,
) -> dict[str, Any]:
    try:
        if body and body.provider:
            _sync_single_item(body.provider, body.secret_value)
        elif body and body.secret_value is not None:
            provider_registry.set_secret(provider_id, body.secret_value)
        result = await provider_gateway.test_connection(
            provider_id, timeout_s=body.timeout_s if body else 15.0
        )
        return result.model_dump()
    except Exception as exc:
        msg = redact_secrets(str(exc), provider_registry.active_secret_values())
        raise HTTPException(status_code=500, detail=msg) from exc


@app.post("/api/providers/{provider_id}/discover", dependencies=[Depends(require_master_auth)])
async def api_discover_models(
    provider_id: str,
    body: ProviderActionPayload | None = None,
) -> dict[str, Any]:
    try:
        if body and body.provider:
            _sync_single_item(body.provider, body.secret_value)
        elif body and body.secret_value is not None:
            provider_registry.set_secret(provider_id, body.secret_value)
        models = await provider_gateway.discover_models(
            provider_id, timeout_s=body.timeout_s if body else 15.0
        )
        return {"provider_id": provider_id, "models": [m.model_dump() for m in models]}
    except GatewayExecutionError as exc:
        status_code = exc.status_code or (
            403 if exc.category == GatewayErrorCategory.POLICY_VIOLATION else 400
        )
        raise HTTPException(
            status_code=status_code,
            detail={"error_code": exc.category.value, "message": str(exc)},
        ) from exc


@app.post("/api/providers/complete", dependencies=[Depends(require_master_auth)])
async def api_complete(body: ProviderCompletionPayload) -> dict[str, Any]:
    try:
        if body.provider:
            _sync_single_item(body.provider, body.secret_value)
        elif body.secret_value is not None:
            provider_registry.set_secret(body.request.provider_id, body.secret_value)
        result = await provider_gateway.complete(body.request)
        return result.model_dump()
    except GatewayExecutionError as exc:
        status_code = exc.status_code or (
            403 if exc.category == GatewayErrorCategory.POLICY_VIOLATION else 400
        )
        raise HTTPException(
            status_code=status_code,
            detail={"error_code": exc.category.value, "message": str(exc)},
        ) from exc


@app.get("/analytics/costs", dependencies=[Depends(require_master_auth)])
async def analytics_costs():
    """Phase 12: cumulative spend per task (USD), by tier and model."""
    tasks = cost_tracker.all_totals()
    total = sum(task["cost_usd"] for task in tasks.values())
    return {"total_cost_usd": round(total, 6), "tasks": tasks}


def _runtime_manager():
    from runtime_service import runtime_manager

    return runtime_manager


@app.get("/api/runtimes/detect", dependencies=[Depends(require_master_auth)])
async def api_runtime_detect(refresh: bool = False) -> dict[str, Any]:
    mgr = _runtime_manager()
    try:
        runtimes = await mgr.detect_runtimes(refresh=refresh)
        return {"runtimes": runtimes}
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/api/runtimes/capabilities", dependencies=[Depends(require_master_auth)])
async def api_runtime_capabilities() -> dict[str, Any]:
    mgr = _runtime_manager()
    try:
        caps = await mgr.get_capabilities()
        return {"capabilities": caps}
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/api/runtimes/sessions", dependencies=[Depends(require_master_auth)])
async def api_runtime_list_sessions(
    agentId: str | None = None, limit: int = 50
) -> dict[str, Any]:
    mgr = _runtime_manager()
    try:
        sessions = await mgr.list_sessions(agent_id=agentId, limit=min(max(limit, 1), 200))
        return {"sessions": sessions}
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/api/runtimes/sessions/start", dependencies=[Depends(require_master_auth)])
async def api_runtime_start_session(payload: dict[str, Any]) -> dict[str, Any]:
    from runtime_service import StartRuntimeSessionRequest

    mgr = _runtime_manager()
    try:
        req = StartRuntimeSessionRequest.model_validate(payload)
        return await mgr.start_session(req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/runtimes/sessions/{session_id}/prompt", dependencies=[Depends(require_master_auth)])
async def api_runtime_prompt(session_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    from runtime_service import PromptRuntimeSessionRequest

    mgr = _runtime_manager()
    try:
        req = PromptRuntimeSessionRequest.model_validate(payload)
        return await mgr.send_prompt(session_id, req)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.get("/api/runtimes/sessions/{session_id}/events", dependencies=[Depends(require_master_auth)])
async def api_runtime_events(session_id: str, afterCursor: int = 0) -> dict[str, Any]:
    mgr = _runtime_manager()
    try:
        return await mgr.poll_events(session_id, after_cursor=max(afterCursor, 0))
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/runtimes/sessions/{session_id}/interrupt", dependencies=[Depends(require_master_auth)])
async def api_runtime_interrupt(session_id: str) -> dict[str, Any]:
    mgr = _runtime_manager()
    try:
        return await mgr.interrupt_session(session_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/runtimes/sessions/{session_id}/stop", dependencies=[Depends(require_master_auth)])
async def api_runtime_stop(session_id: str) -> dict[str, Any]:
    mgr = _runtime_manager()
    try:
        return await mgr.stop_session(session_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.get("/api/runtimes/sessions/{session_id}/status", dependencies=[Depends(require_master_auth)])
async def api_runtime_status(session_id: str) -> dict[str, Any]:
    mgr = _runtime_manager()
    try:
        return await mgr.get_status(session_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


def _orchestrator():
    from orchestrator import orchestrator

    return orchestrator


@app.get("/api/orchestrator/status", dependencies=[Depends(require_master_auth)])
async def api_orchestrator_status() -> dict[str, Any]:
    return _orchestrator().get_status()


@app.post("/api/orchestrator/config", dependencies=[Depends(require_master_auth)])
async def api_orchestrator_config(payload: dict[str, Any]) -> dict[str, Any]:
    orch = _orchestrator()
    if "maxConcurrentCliAgents" in payload:
        orch.set_max_concurrency(int(payload["maxConcurrentCliAgents"]))
    return orch.get_status()


@app.get("/api/orchestrator/agents", dependencies=[Depends(require_master_auth)])
async def api_orchestrator_list_agents() -> dict[str, Any]:
    return {"agents": await _orchestrator().list_agents()}


@app.post("/api/orchestrator/agents", dependencies=[Depends(require_master_auth)])
async def api_orchestrator_upsert_agent(payload: dict[str, Any]) -> dict[str, Any]:
    from lifecycle import CreateAgentSpec

    try:
        spec = CreateAgentSpec.model_validate(payload)
        agent = await _orchestrator().create_agent(spec)
        return {"agent": agent}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/orchestrator/tasks", dependencies=[Depends(require_master_auth)])
async def api_orchestrator_list_tasks(
    ownerAgentId: str | None = None, status: str | None = None
) -> dict[str, Any]:
    return {
        "tasks": await _orchestrator().list_tasks(
            owner_agent_id=ownerAgentId, status=status
        )
    }


@app.post("/api/orchestrator/tasks", dependencies=[Depends(require_master_auth)])
async def api_orchestrator_create_task(payload: dict[str, Any]) -> dict[str, Any]:
    from lifecycle import CreateTaskSpec

    try:
        spec = CreateTaskSpec.model_validate(payload)
        task = await _orchestrator().create_task(spec)
        return {"task": task}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/orchestrator/tasks/{task_id}/dispatch", dependencies=[Depends(require_master_auth)])
async def api_orchestrator_dispatch_task(
    task_id: str, payload: dict[str, Any] | None = None
) -> dict[str, Any]:
    from orchestrator import OrchestratorQueueFullError

    body = payload or {}
    wait = bool(body.get("wait", False))
    timeout_s = float(body.get("timeoutS", 300.0))
    try:
        return await _orchestrator().dispatch_task(
            task_id, timeout_s=min(max(timeout_s, 1.0), 1800.0), wait=wait
        )
    except OrchestratorQueueFullError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/orchestrator/tasks/{task_id}/cancel", dependencies=[Depends(require_master_auth)])
async def api_orchestrator_cancel_task(task_id: str) -> dict[str, Any]:
    try:
        return await _orchestrator().cancel_task(task_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def _approval_gate():
    from approvals import approval_gate

    return approval_gate


def _verifier():
    from verifier import completion_verifier

    return completion_verifier


@app.get("/api/approvals", dependencies=[Depends(require_master_auth)])
async def api_list_approvals(
    decision: str | None = None,
    agentId: str | None = None,
    limit: int = 100,
) -> dict[str, Any]:
    rows = await _approval_gate().list_approvals(
        decision=decision, agent_id=agentId, limit=min(max(limit, 1), 500)
    )
    return {"approvals": rows}


@app.post("/api/approvals/{approval_id}/decide", dependencies=[Depends(require_master_auth)])
async def api_decide_approval(approval_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    raw_dec = str(payload.get("decision") or "").strip().lower()
    if raw_dec not in ("approved", "denied"):
        raise HTTPException(status_code=400, detail="decision must be 'approved' or 'denied'")
    decided_by = str(payload.get("decidedBy") or "operator").strip()[:128] or "operator"
    expected_digest = payload.get("expectedActionDigest")
    try:
        updated = await _approval_gate().decide_approval(
            approval_id=approval_id,
            decision=raw_dec,  # type: ignore[arg-type]
            decided_by=decided_by,
            expected_action_digest=str(expected_digest) if expected_digest else None,
        )
        return {"approval": updated}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/approvals/evaluate", dependencies=[Depends(require_master_auth)])
async def api_evaluate_policy(payload: dict[str, Any]) -> dict[str, Any]:
    from policy import PolicyEngine, classify_action

    agent_id = str(payload.get("agentId") or "dry-run-agent")
    run_id = str(payload.get("runId") or "dry-run")
    session_id = str(payload.get("sessionId") or "dry-run-session")
    workspace_root = str(payload.get("workspaceRoot") or ".")
    tool_call = payload.get("toolCall") if isinstance(payload.get("toolCall"), dict) else {}
    classified = classify_action(
        agent_id=agent_id,
        run_id=run_id,
        session_id=session_id,
        workspace_root=workspace_root,
        tool_call=tool_call,
    )
    cfg = PolicyEngine.parse_profile(payload.get("policyProfile"))
    decision = PolicyEngine().evaluate(cfg, classified)
    return {
        "decision": decision.decision,
        "reason": decision.reason,
        "allowAlwaysPermitted": decision.allow_always_permitted,
        "scope": classified.scope,
        "riskClass": classified.risk_class,
        "canonicalTargets": classified.canonical_targets,
        "insideWorkspace": classified.all_targets_inside_workspace,
        "commandDigest": classified.command_digest,
        "actionDigest": classified.action_digest,
        "summary": classified.summary,
    }


@app.post("/api/orchestrator/tasks/{task_id}/verify", dependencies=[Depends(require_master_auth)])
async def api_orchestrator_verify_task(
    task_id: str, payload: dict[str, Any] | None = None
) -> dict[str, Any]:
    body = payload or {}
    orch = _orchestrator()
    try:
        return await orch.verify_task(
            task_id,
            test_command=body.get("testCommand"),
            authorize_test_run=bool(body.get("authorizeTestRun", False)),
            require_tests=bool(body.get("requireTests", False)),
            artifacts=body.get("artifacts"),
            process_exit_code=body.get("processExitCode"),
            stop_reason=body.get("stopReason"),
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc