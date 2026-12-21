"""
Atelier Cognitive Graph — LangGraph DAG + Memory Matrix + Phase 12 router.

Memory Matrix:
- Redis  — episodic working memory (fast state)
- Qdrant — semantic memory (vector search; MVP dummy 4-D vectors)
- Neo4j  — knowledge graph (entity & dependency mapping)

Phase 12:
- decompose_task (planner) queries semantic memory, decomposes via the LLM
  router when API keys are present (keyword fallback otherwise), and scores
  EVERY sub-task with complexity / model_tier / reasons.
- execute_sub_task routes each step through get_router(task_id).complete()
  and attaches result / model / cost_usd / latency_ms.
- Nodes are async — drive with `await cognitive_app.ainvoke(...)` or
  `cognitive_app.astream(...)` (main.py streams for live updates).
"""

import json
import logging
import os
from typing import TypedDict, List, Dict, Any

from langgraph.graph import StateGraph, END

from router import ModelTier, classify, get_router, verify_environment

logger = logging.getLogger("atelier.graph")

# ==========================================
# 1. LAZY OPTIONAL MEMORY BACKENDS (Never block cold import)
# ==========================================

_redis_client: Any = None
_redis_checked = False
_qdrant_client: Any = None
_qdrant_checked = False
_neo4j_driver: Any = None
_neo4j_checked = False
# Backwards-compatible module attributes kept None until lazy access
redis_client: Any = None
qdrant_client: Any = None
neo4j_driver: Any = None


def get_redis_client() -> Any:
    global _redis_client, _redis_checked
    if _redis_checked:
        return _redis_client
    _redis_checked = True
    if os.environ.get("ATELIER_ENABLE_DOCKER_MEMORY", "0").strip() != "1":
        return None
    try:
        import redis

        client = redis.Redis(
            host=os.environ.get("REDIS_HOST", "localhost"),
            port=int(os.environ.get("REDIS_PORT", "6379")),
            db=0,
            decode_responses=True,
            socket_timeout=0.5,
        )
        client.ping()
        _redis_client = client
    except Exception as exc:
        logger.debug("Optional Redis backend unavailable (%s)", exc)
        _redis_client = None
    return _redis_client


def get_qdrant_client() -> Any:
    global _qdrant_client, _qdrant_checked
    if _qdrant_checked:
        return _qdrant_client
    _qdrant_checked = True
    if os.environ.get("ATELIER_ENABLE_DOCKER_MEMORY", "0").strip() != "1":
        return None
    try:
        from qdrant_client import QdrantClient

        client = QdrantClient(host="localhost", port=6333, timeout=0.75)
        client.get_collection("atelier_memory")
        _qdrant_client = client
    except Exception as exc:
        logger.debug("Optional Qdrant backend unavailable (%s)", exc)
        _qdrant_client = None
    return _qdrant_client


def get_neo4j_driver() -> Any:
    global _neo4j_driver, _neo4j_checked
    if _neo4j_checked:
        return _neo4j_driver
    _neo4j_checked = True
    neo4j_password = os.environ.get("NEO4J_PASSWORD", "").strip()
    if not neo4j_password:
        return None
    try:
        from neo4j import GraphDatabase

        uri = os.environ.get("NEO4J_URI", "bolt://localhost:7687")
        user = os.environ.get("NEO4J_USER", "neo4j")
        _neo4j_driver = GraphDatabase.driver(uri, auth=(user, neo4j_password))
    except Exception as exc:
        logger.debug("Optional Neo4j backend unavailable (%s)", exc)
        _neo4j_driver = None
    return _neo4j_driver


def save_to_graph_memory(task_id: str, sub_task_id: str, role: str, task_name: str,
                         model_tier: str | None = None, model: str | None = None):
    """Saves task completion and relationships to optional Neo4j Knowledge Graph."""
    driver = get_neo4j_driver()
    if driver is None:
        return
    try:
        with driver.session() as session:
            session.run(
                """
                MERGE (t:Task {id: $task_id})
                MERGE (st:SubTask {id: $sub_task_id}) 
                SET st.name = $task_name, st.status = 'completed', st.role = $role,
                    st.model_tier = $model_tier, st.model = $model
                MERGE (t)-[:HAS_SUBTASK]->(st)
                MERGE (r:Role {name: $role})
                MERGE (r)-[:EXECUTED]->(st)
                """,
                task_id=task_id, sub_task_id=sub_task_id, task_name=task_name,
                role=role, model_tier=model_tier, model=model
            )
    except Exception as e:
        logger.warning("Neo4j save failed: %s", e)

# ==========================================
# 2. COGNITIVE GRAPH STATE & NODES
# ==========================================

class TaskState(TypedDict):
    task_id: str
    prompt: str
    sub_tasks: List[Dict[str, Any]]
    current_index: int
    context: str


PLANNER_ROLES = ["Research", "Engineering", "Frontend", "Backend", "QA", "DevOps"]
CODE_ROLES = {"Engineering", "Backend", "Frontend", "DevOps"}
SECURITY_MARKERS = ("security", "auth", "login", "password", "token", "vulnerability")


def _llm_available() -> bool:
    return not verify_environment()


def _plan_with_keywords(prompt: str) -> List[Dict[str, Any]]:
    """Built-in decomposition — preserved exactly (zero-dependency fallback)."""
    lowered = prompt.lower()
    if "auth" in lowered or "login" in lowered:
        return [
            {"id": "backend_1", "role": "Backend", "task": "Build Database Schema & API Endpoints", "status": "pending"},
            {"id": "frontend_1", "role": "Frontend", "task": "Build Login UI Component", "status": "pending", "depends_on": "backend_1"},
            {"id": "qa_1", "role": "QA", "task": "Write Security Tests", "status": "pending", "depends_on": "frontend_1"}
        ]
    return [
        {"id": "research_1", "role": "Research", "task": f"Analyze requirements for: {prompt}", "status": "pending"},
        {"id": "dev_1", "role": "Engineering", "task": "Implement core logic", "status": "pending", "depends_on": "research_1"},
        {"id": "qa_1", "role": "QA", "task": "Run test suite", "status": "pending", "depends_on": "dev_1"}
    ]


def _parse_plan(raw: str) -> List[Dict[str, Any]] | None:
    """Best-effort JSON extraction from the planner LLM's reply."""
    try:
        start, end = raw.find("["), raw.rfind("]")
        if start == -1 or end <= start:
            return None
        items = json.loads(raw[start:end + 1])
    except Exception:
        return None
    if not isinstance(items, list) or not items:
        return None
    sub_tasks: List[Dict[str, Any]] = []
    for position, item in enumerate(items, start=1):
        if not isinstance(item, dict):
            continue
        task = item.get("task")
        if not isinstance(task, str) or not task.strip():
            continue
        role = item.get("role") if item.get("role") in PLANNER_ROLES else "Engineering"
        depends_on = item.get("depends_on")
        sub_tasks.append({
            "id": str(item.get("id") or f"step_{position}"),
            "role": role,
            "task": task.strip(),
            "status": "pending",
            "depends_on": depends_on if isinstance(depends_on, str) else None,
        })
    return sub_tasks or None


async def _plan_with_llm(task_id: str, prompt: str, context: str) -> List[Dict[str, Any]] | None:
    """LLM decomposition through the router (SMART tier). None = use fallback."""
    if not _llm_available():
        return None
    system = (
        "You are the CEO Brain of Atelier, an AI company. Decompose the CEO's task "
        "into 2 to 5 sequential sub-tasks for your AI employees. Reply with ONLY a "
        'JSON array, no prose: [{"id": "step_1", "role": "<one of: '
        + ", ".join(PLANNER_ROLES) + '>", "task": "<one-sentence instruction>", '
        '"depends_on": <previous step id or null>}]'
    )
    messages = [
        {"role": "system", "content": system},
        {"role": "user", "content": f"CEO task: {prompt}\n\nPrior context from semantic memory: {context}"},
    ]
    try:
        result = await get_router(task_id).complete(
            messages, step_id="planner", tier=ModelTier.SMART,
            temperature=0.2, max_tokens=800,
        )
    except Exception as exc:
        logger.warning("LLM planner failed (%s) — using keyword decomposition", exc)
        return None
    return _parse_plan(result["content"])


async def decompose_task(state: TaskState):
    """The CEO Brain decomposes the prompt, preserving injected Phase 6 scoped context."""
    prompt = state["prompt"]

    # 1. Preserve Phase 6 SQLite FTS5 scoped context if already assembled by orchestrator
    context = str(state.get("context") or "").strip()
    if not context:
        context = "No prior context found."
        qclient = get_qdrant_client()
        if qclient is not None:
            try:
                search_response = qclient.query_points(
                    collection_name="atelier_memory",
                    query=[0.1, 0.2, 0.3, 0.4],
                    limit=1,
                )
                if search_response.points:
                    payload = search_response.points[0].payload
                    if payload is not None:
                        context = payload.get("context", "No prior context found.")
            except Exception:
                context = "Semantic memory offline."

    state["context"] = context

    # 2. Decompose: LLM planner when the router is usable, built-in fallback otherwise
    sub_tasks = await _plan_with_llm(state["task_id"], prompt, context)
    if sub_tasks is None:
        sub_tasks = _plan_with_keywords(prompt)

    # 3. Planner scoring (Phase 12): every step gets complexity / model_tier / reasons
    for index, sub_task in enumerate(sub_tasks):
        lowered = sub_task["task"].lower()
        sub_task.update(classify(
            sub_task["task"],
            dag_depth=index,
            dependencies=1 if sub_task.get("depends_on") else 0,
            has_code=sub_task.get("role") in CODE_ROLES,
            security_sensitive=any(marker in lowered for marker in SECURITY_MARKERS),
        ))

    state["sub_tasks"] = sub_tasks
    state["current_index"] = 0
    return state


async def _work_sub_task(state: TaskState, sub_task: Dict[str, Any]) -> None:
    """The agent works its sub-task through the routed LLM."""
    task_id = state["task_id"]
    system = (
        f"You are the {sub_task['role']} agent at Atelier, an AI company. "
        "Do your part of the CEO's task. Be concise and concrete."
    )
    user = (
        f"CEO's task: {state['prompt']}\n"
        f"Your assignment: {sub_task['task']}\n"
        f"Context from memory: {state['context']}"
    )
    try:
        result = await get_router(task_id).complete(
            [{"role": "system", "content": system}, {"role": "user", "content": user}],
            step_id=sub_task["id"],
            tier=sub_task.get("model_tier", "smart"),
        )
        sub_task["result"] = result["content"]
        sub_task["model"] = result["model"]
        sub_task["model_tier"] = result["tier"]
        sub_task["cost_usd"] = result["cost_usd"]
        sub_task["latency_ms"] = result["latency_ms"]
    except Exception as exc:
        # Zero-key / offline mode: keep the DAG alive with a simulated result.
        logger.warning("[%s/%s] router failed (%s) — simulated result", task_id, sub_task["id"], exc)
        sub_task["result"] = f"[router offline] Simulated completion of: {sub_task['task']}"
        sub_task["model"] = "simulated"


async def execute_sub_task(state: TaskState):
    """Executes sub-task, saves state to Episodic Memory (Redis) and Graph Memory (Neo4j)."""
    idx = state["current_index"]
    if idx < len(state["sub_tasks"]):
        sub_task = state["sub_tasks"][idx]

        # 1. The agent works the step (routed LLM — Phase 12)
        await _work_sub_task(state, sub_task)

        # 2. Mark completed (preserved)
        sub_task["status"] = "completed"

        # 3. Optional Redis state mirror
        rclient = get_redis_client()
        if rclient is not None:
            try:
                rclient.set(f"task:{state['task_id']}:state", json.dumps(state))
            except Exception as exc:
                logger.warning("Redis state save skipped (%s)", exc)

        # 4. Save to Neo4j Knowledge Graph (Dependency tracking)
        save_to_graph_memory(
            state["task_id"], sub_task["id"], sub_task["role"], sub_task["task"],
            model_tier=sub_task.get("model_tier"), model=sub_task.get("model"),
        )

        state["current_index"] += 1
    return state


def should_continue(state: TaskState):
    """Routing condition to continue the graph or end."""
    if state["current_index"] < len(state["sub_tasks"]):
        return "execute"
    return END

# ==========================================
# 3. BUILD THE GRAPH
# ==========================================

workflow = StateGraph(TaskState)
workflow.add_node("decompose", decompose_task)
workflow.add_node("execute", execute_sub_task)

workflow.set_entry_point("decompose")
workflow.add_conditional_edges(
    "decompose",
    should_continue,
    {
        "execute": "execute",
        END: END
    }
)
workflow.add_conditional_edges(
    "execute",
    should_continue,
    {
        "execute": "execute",
        END: END
    }
)

# Default compiled graph (stateless / per-call invocation)
cognitive_app = workflow.compile()


def compile_durable_cognitive_app(checkpointer: Any = None):
    """Builds a checkpoint-backed LangGraph instance for durable multi-step recovery."""
    return workflow.compile(checkpointer=checkpointer)