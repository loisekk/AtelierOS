"""Isolated LangGraph SQLite CheckpointStore (`langgraph_checkpoints.db`).

Strict ownership boundary:
- Rust owns AtelierOS canonical state (`atelieros.db`).
- LangGraph owns ONLY durable graph resume state inside `<app_data_dir>/langgraph_checkpoints.db`.
- Strict MessagePack deserialization (`LANGGRAPH_STRICT_MSGPACK=true` + `pickle_fallback=False`)
  prevents untrusted pickle execution during checkpoint restore.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Iterator, Sequence
import os
from pathlib import Path
import random
import sqlite3
import threading
from typing import Any

# Enable strict MessagePack validation before constructing LangGraph serializers.
os.environ.setdefault("LANGGRAPH_STRICT_MSGPACK", "true")

from langchain_core.runnables import RunnableConfig  # noqa: E402
from langgraph.checkpoint.base import (  # noqa: E402
    WRITES_IDX_MAP,
    BaseCheckpointSaver,
    ChannelVersions,
    Checkpoint,
    CheckpointMetadata,
    CheckpointTuple,
    get_checkpoint_id,
    get_checkpoint_metadata,
)
try:
    from langgraph.checkpoint.memory import writes_sort_key  # type: ignore[attr-defined]  # noqa: E402
except ImportError:
    def writes_sort_key(task_path: str, task_id: str, idx: int) -> tuple[Any, ...]:
        parsed_path = (
            tuple(int(part) if part.isdigit() else part for part in task_path.split(","))
            if task_path
            else ()
        )
        return (parsed_path, task_id, idx)
from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer  # noqa: E402


def resolve_checkpoint_db_path(explicit_path: str | Path | None = None) -> Path:
    """Resolves isolated LangGraph checkpoint DB path without touching Rust `atelieros.db`."""
    if explicit_path is not None:
        return Path(explicit_path)
    env_override = os.environ.get("ATELIER_LANGGRAPH_CHECKPOINT_DB", "").strip()
    if env_override:
        return Path(env_override)
    data_dir = os.environ.get("ATELIEROS_DATA_DIR", "").strip()
    if data_dir:
        return Path(data_dir) / "langgraph_checkpoints.db"
    if os.name == "nt":
        appdata = os.environ.get("APPDATA", "").strip()
        if appdata:
            return Path(appdata) / "com.atelieros.desktop" / "langgraph_checkpoints.db"
    return Path(__file__).resolve().parent / "langgraph_checkpoints.db"


class SqliteCheckpointSaver(BaseCheckpointSaver[str]):
    """Durable WAL SQLite checkpointer dedicated exclusively to LangGraph thread recovery."""

    def __init__(self, db_path: str | Path | None = None) -> None:
        serde = JsonPlusSerializer(pickle_fallback=False)
        super().__init__(serde=serde)
        self.db_path = resolve_checkpoint_db_path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            self._conn.execute("PRAGMA journal_mode = WAL;")
            self._conn.execute("PRAGMA synchronous = NORMAL;")
            self._conn.execute("PRAGMA busy_timeout = 5000;")
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS checkpoints (
                    thread_id TEXT NOT NULL,
                    checkpoint_ns TEXT NOT NULL DEFAULT '',
                    checkpoint_id TEXT NOT NULL,
                    parent_checkpoint_id TEXT,
                    ckpt_type TEXT NOT NULL,
                    ckpt_data BLOB NOT NULL,
                    meta_type TEXT NOT NULL,
                    meta_data BLOB NOT NULL,
                    PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id)
                );
                CREATE TABLE IF NOT EXISTS checkpoint_blobs (
                    thread_id TEXT NOT NULL,
                    checkpoint_ns TEXT NOT NULL DEFAULT '',
                    channel TEXT NOT NULL,
                    version TEXT NOT NULL,
                    blob_type TEXT NOT NULL,
                    blob_data BLOB NOT NULL,
                    PRIMARY KEY (thread_id, checkpoint_ns, channel, version)
                );
                CREATE TABLE IF NOT EXISTS checkpoint_writes (
                    thread_id TEXT NOT NULL,
                    checkpoint_ns TEXT NOT NULL DEFAULT '',
                    checkpoint_id TEXT NOT NULL,
                    task_id TEXT NOT NULL,
                    idx INTEGER NOT NULL,
                    channel TEXT NOT NULL,
                    val_type TEXT NOT NULL,
                    val_data BLOB NOT NULL,
                    task_path TEXT NOT NULL DEFAULT '',
                    PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id, task_id, idx)
                );
                """
            )
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def _load_blobs(
        self, thread_id: str, checkpoint_ns: str, versions: ChannelVersions
    ) -> dict[str, Any]:
        result: dict[str, Any] = {}
        with self._lock:
            for k, ver in versions.items():
                row = self._conn.execute(
                    "SELECT blob_type, blob_data FROM checkpoint_blobs "
                    "WHERE thread_id=? AND checkpoint_ns=? AND channel=? AND version=?",
                    (thread_id, checkpoint_ns, k, str(ver)),
                ).fetchone()
                if not row or row[0] == "empty":
                    continue
                result[k] = self.serde.loads_typed((row[0], bytes(row[1])))
        return result

    def _ordered_writes(
        self, thread_id: str, checkpoint_ns: str, checkpoint_id: str
    ) -> list[tuple[str, str, tuple[str, bytes], str]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT task_id, idx, channel, val_type, val_data, task_path "
                "FROM checkpoint_writes "
                "WHERE thread_id=? AND checkpoint_ns=? AND checkpoint_id=?",
                (thread_id, checkpoint_ns, checkpoint_id),
            ).fetchall()
        items = [
            (r[0], int(r[1]), r[2], (r[3], bytes(r[4])), r[5] or "")
            for r in rows
        ]
        items.sort(key=lambda r: writes_sort_key(r[4], r[0], r[1]))
        return [(tid, ch, typed_val, tpath) for tid, _idx, ch, typed_val, tpath in items]

    def get_tuple(self, config: RunnableConfig) -> CheckpointTuple | None:
        thread_id: str = config["configurable"]["thread_id"]
        checkpoint_ns: str = config["configurable"].get("checkpoint_ns", "")
        ckpt_id = get_checkpoint_id(config)
        with self._lock:
            if ckpt_id:
                row = self._conn.execute(
                    "SELECT checkpoint_id, ckpt_type, ckpt_data, meta_type, meta_data, parent_checkpoint_id "
                    "FROM checkpoints WHERE thread_id=? AND checkpoint_ns=? AND checkpoint_id=?",
                    (thread_id, checkpoint_ns, ckpt_id),
                ).fetchone()
            else:
                row = self._conn.execute(
                    "SELECT checkpoint_id, ckpt_type, ckpt_data, meta_type, meta_data, parent_checkpoint_id "
                    "FROM checkpoints WHERE thread_id=? AND checkpoint_ns=? "
                    "ORDER BY checkpoint_id DESC LIMIT 1",
                    (thread_id, checkpoint_ns),
                ).fetchone()
        if not row:
            return None

        resolved_id, c_type, c_bytes, m_type, m_bytes, parent_id = row
        checkpoint_: Checkpoint = self.serde.loads_typed((c_type, bytes(c_bytes)))
        writes = self._ordered_writes(thread_id, checkpoint_ns, resolved_id)
        return CheckpointTuple(
            config={
                "configurable": {
                    "thread_id": thread_id,
                    "checkpoint_ns": checkpoint_ns,
                    "checkpoint_id": resolved_id,
                }
            },
            checkpoint={
                **checkpoint_,
                "channel_values": self._load_blobs(
                    thread_id, checkpoint_ns, checkpoint_["channel_versions"]
                ),
            },
            metadata=self.serde.loads_typed((m_type, bytes(m_bytes))),
            pending_writes=[
                (tid, ch, self.serde.loads_typed(typed_val))
                for tid, ch, typed_val, _ in writes
            ],
            parent_config=(
                {
                    "configurable": {
                        "thread_id": thread_id,
                        "checkpoint_ns": checkpoint_ns,
                        "checkpoint_id": parent_id,
                    }
                }
                if parent_id
                else None
            ),
        )

    def list(
        self,
        config: RunnableConfig | None,
        *,
        filter: dict[str, Any] | None = None,
        before: RunnableConfig | None = None,
        limit: int | None = None,
    ) -> Iterator[CheckpointTuple]:
        params: list[Any] = []
        where: list[str] = []
        if config:
            where.append("thread_id = ?")
            params.append(config["configurable"]["thread_id"])
            if "checkpoint_ns" in config["configurable"]:
                where.append("checkpoint_ns = ?")
                params.append(config["configurable"]["checkpoint_ns"])
            cid = get_checkpoint_id(config)
            if cid:
                where.append("checkpoint_id = ?")
                params.append(cid)
        if before:
            bcid = get_checkpoint_id(before)
            if bcid:
                where.append("checkpoint_id < ?")
                params.append(bcid)
        clause = f"WHERE {' AND '.join(where)}" if where else ""
        sql = (
            "SELECT thread_id, checkpoint_ns, checkpoint_id, ckpt_type, ckpt_data, "
            "meta_type, meta_data, parent_checkpoint_id FROM checkpoints "
            f"{clause} ORDER BY checkpoint_id DESC"
        )
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()

        remaining = limit
        for tid, ns, cid, c_type, c_bytes, m_type, m_bytes, parent_id in rows:
            metadata = self.serde.loads_typed((m_type, bytes(m_bytes)))
            if filter and not all(metadata.get(k) == v for k, v in filter.items()):
                continue
            if remaining is not None:
                if remaining <= 0:
                    break
                remaining -= 1
            ckpt_: Checkpoint = self.serde.loads_typed((c_type, bytes(c_bytes)))
            writes = self._ordered_writes(tid, ns, cid)
            yield CheckpointTuple(
                config={"configurable": {"thread_id": tid, "checkpoint_ns": ns, "checkpoint_id": cid}},
                checkpoint={
                    **ckpt_,
                    "channel_values": self._load_blobs(tid, ns, ckpt_["channel_versions"]),
                },
                metadata=metadata,
                parent_config=(
                    {"configurable": {"thread_id": tid, "checkpoint_ns": ns, "checkpoint_id": parent_id}}
                    if parent_id
                    else None
                ),
                pending_writes=[
                    (w_tid, w_ch, self.serde.loads_typed(val)) for w_tid, w_ch, val, _ in writes
                ],
            )

    def put(
        self,
        config: RunnableConfig,
        checkpoint: Checkpoint,
        metadata: CheckpointMetadata,
        new_versions: ChannelVersions,
    ) -> RunnableConfig:
        c = checkpoint.copy()
        thread_id = config["configurable"]["thread_id"]
        checkpoint_ns = config["configurable"].get("checkpoint_ns", "")
        parent_id = config["configurable"].get("checkpoint_id")
        values: dict[str, Any] = c.pop("channel_values", {})  # type: ignore[misc]
        c_type, c_bytes = self.serde.dumps_typed(c)
        m_type, m_bytes = self.serde.dumps_typed(get_checkpoint_metadata(config, metadata))

        with self._lock:
            for k, v in new_versions.items():
                b_type, b_bytes = (
                    self.serde.dumps_typed(values[k]) if k in values else ("empty", b"")
                )
                self._conn.execute(
                    "INSERT OR REPLACE INTO checkpoint_blobs "
                    "(thread_id, checkpoint_ns, channel, version, blob_type, blob_data) "
                    "VALUES (?, ?, ?, ?, ?, ?)",
                    (thread_id, checkpoint_ns, k, str(v), b_type, b_bytes),
                )
            self._conn.execute(
                "INSERT OR REPLACE INTO checkpoints "
                "(thread_id, checkpoint_ns, checkpoint_id, parent_checkpoint_id, "
                "ckpt_type, ckpt_data, meta_type, meta_data) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    thread_id,
                    checkpoint_ns,
                    checkpoint["id"],
                    parent_id,
                    c_type,
                    c_bytes,
                    m_type,
                    m_bytes,
                ),
            )
            self._conn.commit()
        return {
            "configurable": {
                "thread_id": thread_id,
                "checkpoint_ns": checkpoint_ns,
                "checkpoint_id": checkpoint["id"],
            }
        }

    def put_writes(
        self,
        config: RunnableConfig,
        writes: Sequence[tuple[str, Any]],
        task_id: str,
        task_path: str = "",
    ) -> None:
        thread_id = config["configurable"]["thread_id"]
        checkpoint_ns = config["configurable"].get("checkpoint_ns", "")
        checkpoint_id = config["configurable"]["checkpoint_id"]
        with self._lock:
            for idx, (channel, value) in enumerate(writes):
                mapped_idx = WRITES_IDX_MAP.get(channel, idx)
                v_type, v_bytes = self.serde.dumps_typed(value)
                sql = (
                    "INSERT OR IGNORE INTO checkpoint_writes "
                    "(thread_id, checkpoint_ns, checkpoint_id, task_id, idx, channel, val_type, val_data, task_path) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
                    if mapped_idx >= 0
                    else "INSERT OR REPLACE INTO checkpoint_writes "
                    "(thread_id, checkpoint_ns, checkpoint_id, task_id, idx, channel, val_type, val_data, task_path) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
                )
                self._conn.execute(
                    sql,
                    (
                        thread_id,
                        checkpoint_ns,
                        checkpoint_id,
                        task_id,
                        mapped_idx,
                        channel,
                        v_type,
                        v_bytes,
                        task_path,
                    ),
                )
            self._conn.commit()

    def delete_thread(self, thread_id: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM checkpoints WHERE thread_id=?", (thread_id,))
            self._conn.execute("DELETE FROM checkpoint_blobs WHERE thread_id=?", (thread_id,))
            self._conn.execute("DELETE FROM checkpoint_writes WHERE thread_id=?", (thread_id,))
            self._conn.commit()

    async def aget_tuple(self, config: RunnableConfig) -> CheckpointTuple | None:
        return await asyncio.to_thread(self.get_tuple, config)

    async def alist(
        self,
        config: RunnableConfig | None,
        *,
        filter: dict[str, Any] | None = None,
        before: RunnableConfig | None = None,
        limit: int | None = None,
    ) -> AsyncIterator[CheckpointTuple]:
        rows = await asyncio.to_thread(
            lambda: list(self.list(config, filter=filter, before=before, limit=limit))
        )
        for item in rows:
            yield item

    async def aput(
        self,
        config: RunnableConfig,
        checkpoint: Checkpoint,
        metadata: CheckpointMetadata,
        new_versions: ChannelVersions,
    ) -> RunnableConfig:
        return await asyncio.to_thread(self.put, config, checkpoint, metadata, new_versions)

    async def aput_writes(
        self,
        config: RunnableConfig,
        writes: Sequence[tuple[str, Any]],
        task_id: str,
        task_path: str = "",
    ) -> None:
        await asyncio.to_thread(self.put_writes, config, writes, task_id, task_path)

    async def adelete_thread(self, thread_id: str) -> None:
        await asyncio.to_thread(self.delete_thread, thread_id)

    def get_next_version(self, current: str | None, channel: None) -> str:
        if current is None:
            current_v = 0
        elif isinstance(current, int):
            current_v = current
        else:
            current_v = int(str(current).split(".")[0])
        next_v = current_v + 1
        next_h = random.random()
        return f"{next_v:032}.{next_h:016}"
