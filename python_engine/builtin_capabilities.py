"""Phase 6 Built-in Workspace & Knowledge Capability Providers."""

from __future__ import annotations

import asyncio
import os
import subprocess
from pathlib import Path
from typing import Any

from capability_registry import CapabilityManifest, InvocationContext
from memory_service import MemoryCaller, MemoryService
from policy import resolve_within_workspace
from skills_service import SkillsService

_MAX_FILE_READ_BYTES = 64 * 1024


class BuiltinCapabilityProvider:
    """Wraps workspace file ops and read-only git inspection without duplicating logic."""

    provider_id: str = "builtin_workspace"

    def __init__(self, *, allowed_write_roots: list[str] | None = None) -> None:
        self._allowed_write_roots = allowed_write_roots

    async def discover_capabilities(self) -> list[CapabilityManifest]:
        return [
            CapabilityManifest(
                capability_id="builtin.workspace.read_file",
                provider_id=self.provider_id,
                kind="builtin",
                name="read_file",
                display_name="Read Workspace File",
                description="Read a UTF-8 file inside the agent's canonical workspace root.",
                version="1.0.0",
                input_schema={
                    "type": "object",
                    "required": ["path"],
                    "properties": {
                        "path": {"type": "string", "minLength": 1, "maxLength": 512},
                        "maxBytes": {"type": "integer", "minimum": 1, "maximum": 65536},
                    },
                    "additionalProperties": False,
                },
                source_ref="builtin",
                risk_class="read_only_local",
                approval_policy="auto_allow",
                required_scopes=("fs_read",),
            ),
            CapabilityManifest(
                capability_id="builtin.workspace.list_dir",
                provider_id=self.provider_id,
                kind="builtin",
                name="list_dir",
                display_name="List Workspace Directory",
                description="List entries in a directory inside the agent's canonical workspace root.",
                version="1.0.0",
                input_schema={
                    "type": "object",
                    "properties": {
                        "path": {"type": "string", "maxLength": 512},
                    },
                    "additionalProperties": False,
                },
                source_ref="builtin",
                risk_class="read_only_local",
                approval_policy="auto_allow",
                required_scopes=("fs_read",),
            ),
            CapabilityManifest(
                capability_id="builtin.workspace.write_file",
                provider_id=self.provider_id,
                kind="builtin",
                name="write_file",
                display_name="Write Workspace File",
                description="Write UTF-8 content to a file strictly inside the workspace root (approval gated).",
                version="1.0.0",
                input_schema={
                    "type": "object",
                    "required": ["path", "content"],
                    "properties": {
                        "path": {"type": "string", "minLength": 1, "maxLength": 512},
                        "content": {"type": "string", "maxLength": 65536},
                    },
                    "additionalProperties": False,
                },
                source_ref="builtin",
                risk_class="workspace_write",
                approval_policy="grant_or_approve",
                required_scopes=("fs_write",),
            ),
            CapabilityManifest(
                capability_id="builtin.workspace.git_status",
                provider_id=self.provider_id,
                kind="builtin",
                name="git_status",
                display_name="Inspect Git Status",
                description="Inspect git working tree status inside the canonical workspace root.",
                version="1.0.0",
                input_schema={
                    "type": "object",
                    "properties": {},
                    "additionalProperties": False,
                },
                source_ref="builtin",
                risk_class="read_only_local",
                approval_policy="auto_allow",
                required_scopes=("fs_read",),
            ),
        ]

    async def probe_availability(self) -> dict[str, Any]:
        return {"providerId": self.provider_id, "available": True}

    async def invoke(
        self,
        capability_id: str,
        arguments: dict[str, Any],
        *,
        context: InvocationContext,
    ) -> Any:
        ws = context.workspace_root
        if capability_id == "builtin.workspace.read_file":
            resolved, inside = resolve_within_workspace(ws, str(arguments["path"]))
            if not inside:
                raise PermissionError("Path outside workspace")
            target = Path(resolved)
            if not target.is_file():
                raise FileNotFoundError(f"File not found: {arguments['path']}")
            max_b = min(int(arguments.get("maxBytes") or _MAX_FILE_READ_BYTES), _MAX_FILE_READ_BYTES)
            return {
                "path": resolved,
                "content": target.read_bytes()[:max_b].decode("utf-8", errors="replace"),
            }

        if capability_id == "builtin.workspace.list_dir":
            rel = str(arguments.get("path") or ".")
            resolved, inside = resolve_within_workspace(ws, rel)
            if not inside:
                raise PermissionError("Path outside workspace")
            target = Path(resolved)
            if not target.is_dir():
                raise NotADirectoryError(f"Directory not found: {rel}")
            entries = sorted(p.name + ("/" if p.is_dir() else "") for p in target.iterdir())[:200]
            return {"path": resolved, "entries": entries}

        if capability_id == "builtin.workspace.write_file":
            resolved, inside = resolve_within_workspace(ws, str(arguments["path"]))
            if not inside:
                raise PermissionError("Path outside workspace")
            target = Path(resolved)
            target.parent.mkdir(parents=True, exist_ok=True)
            content = str(arguments["content"])
            target.write_text(content, encoding="utf-8", newline="\n")
            return {"path": resolved, "bytesWritten": len(content.encode("utf-8"))}

        if capability_id == "builtin.workspace.git_status":
            proc = await asyncio.to_thread(
                subprocess.run,
                ["git", "status", "--short"],
                cwd=ws,
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )
            return {"exitCode": proc.returncode, "stdout": proc.stdout[:32_768]}

        raise KeyError(f"Unknown built-in capability '{capability_id}'")

    async def cancel(self, invocation_id: str) -> None:
        return None

    async def shutdown(self) -> None:
        return None


class KnowledgeCapabilityProvider:
    """Exposes scoped Memory, Episodic Recall, and Progressive Skills cleanly through the registry."""

    provider_id: str = "knowledge_core"

    def __init__(
        self,
        *,
        memory_service: MemoryService | None = None,
        skills_service: SkillsService | None = None,
    ) -> None:
        self._memory = memory_service
        self._skills = skills_service

    async def discover_capabilities(self) -> list[CapabilityManifest]:
        return [
            CapabilityManifest(
                capability_id="knowledge.memory.search",
                provider_id=self.provider_id,
                kind="knowledge",
                name="memory_search",
                display_name="Search Scoped Memory",
                description="Search authorized long-term semantic memories using FTS5 ranking.",
                version="1.0.0",
                input_schema={
                    "type": "object",
                    "required": ["query"],
                    "properties": {
                        "query": {"type": "string", "minLength": 1, "maxLength": 300},
                        "scopeTypes": {"type": "array", "items": {"type": "string"}},
                        "category": {"type": "string"},
                        "limit": {"type": "integer", "minimum": 1, "maximum": 20},
                    },
                    "additionalProperties": False,
                },
                source_ref="knowledge_core",
                risk_class="read_only_local",
                approval_policy="auto_allow",
            ),
            CapabilityManifest(
                capability_id="knowledge.memory.propose",
                provider_id=self.provider_id,
                kind="knowledge",
                name="memory_propose",
                display_name="Propose Memory Candidate",
                description="Stage a candidate memory entry for human review (never commits directly).",
                version="1.0.0",
                input_schema={
                    "type": "object",
                    "required": ["scopeType", "category", "title", "content", "sourceId"],
                    "properties": {
                        "scopeType": {"type": "string", "enum": ["project", "agent_private", "shared", "user_global"]},
                        "category": {"type": "string"},
                        "title": {"type": "string", "minLength": 1, "maxLength": 160},
                        "content": {"type": "string", "minLength": 1, "maxLength": 2400},
                        "sourceId": {"type": "string", "minLength": 1, "maxLength": 128},
                    },
                    "additionalProperties": False,
                },
                source_ref="knowledge_core",
                risk_class="workspace_write",
                approval_policy="auto_allow",
            ),
            CapabilityManifest(
                capability_id="knowledge.recall.search",
                provider_id=self.provider_id,
                kind="knowledge",
                name="session_search",
                display_name="Search Historical Sessions",
                description="Search prior authorized execution events, tasks, and sessions.",
                version="1.0.0",
                input_schema={
                    "type": "object",
                    "required": ["query"],
                    "properties": {
                        "query": {"type": "string", "minLength": 1, "maxLength": 300},
                        "limit": {"type": "integer", "minimum": 1, "maximum": 25},
                    },
                    "additionalProperties": False,
                },
                source_ref="knowledge_core",
                risk_class="read_only_local",
                approval_policy="auto_allow",
            ),
            CapabilityManifest(
                capability_id="knowledge.skills.load",
                provider_id=self.provider_id,
                kind="knowledge",
                name="skill_load",
                display_name="Load Skill Instructions",
                description="Load Level 1 instructions for an approved Agent Skill without executing scripts.",
                version="1.0.0",
                input_schema={
                    "type": "object",
                    "required": ["skillId"],
                    "properties": {
                        "skillId": {"type": "string", "minLength": 1, "maxLength": 128},
                    },
                    "additionalProperties": False,
                },
                source_ref="knowledge_core",
                risk_class="read_only_local",
                approval_policy="auto_allow",
            ),
            CapabilityManifest(
                capability_id="knowledge.skills.read_reference",
                provider_id=self.provider_id,
                kind="knowledge",
                name="skill_read_reference",
                display_name="Read Skill Reference",
                description="Read a canonical Level 2 reference/asset/script file read-only.",
                version="1.0.0",
                input_schema={
                    "type": "object",
                    "required": ["skillId", "relPath"],
                    "properties": {
                        "skillId": {"type": "string", "minLength": 1, "maxLength": 128},
                        "relPath": {"type": "string", "minLength": 1, "maxLength": 256},
                    },
                    "additionalProperties": False,
                },
                source_ref="knowledge_core",
                risk_class="read_only_local",
                approval_policy="auto_allow",
            ),
        ]

    async def probe_availability(self) -> dict[str, Any]:
        return {
            "providerId": self.provider_id,
            "available": self._memory is not None or self._skills is not None,
        }

    async def invoke(
        self,
        capability_id: str,
        arguments: dict[str, Any],
        *,
        context: InvocationContext,
    ) -> Any:
        caller = MemoryCaller(
            caller_agent_id=context.agent_id,
            project_workspace=context.workspace_root,
            is_human_caller=False,
        )
        if capability_id == "knowledge.memory.search":
            if self._memory is None:
                raise RuntimeError("Memory service unavailable")
            res = await self._memory.retrieve_for_context(
                caller=caller,
                query=str(arguments["query"]),
                scope_types=arguments.get("scopeTypes"),
                category=arguments.get("category"),
                max_records=int(arguments.get("limit") or 6),
            )
            return {
                "citations": res.citations,
                "blocks": res.rendered_blocks,
                "rankingMode": res.ranking_mode,
                "tokensUsed": res.tokens_used,
            }

        if capability_id == "knowledge.memory.propose":
            if self._memory is None:
                raise RuntimeError("Memory service unavailable")
            return await self._memory.stage_candidate(
                proposer_agent_id=context.agent_id,
                operation="create",
                scope_type=str(arguments["scopeType"]),
                project_workspace=context.workspace_root,
                category=str(arguments["category"]),
                title=str(arguments["title"]),
                proposed_content=str(arguments["content"]),
                source_type="execution_event",
                source_id=str(arguments["sourceId"]),
            )

        if capability_id == "knowledge.recall.search":
            if self._memory is None:
                raise RuntimeError("Memory service unavailable")
            hits = await self._memory.recall_sessions(
                caller=caller,
                query=str(arguments["query"]),
                limit=int(arguments.get("limit") or 10),
            )
            return {"hits": hits}

        if capability_id == "knowledge.skills.load":
            if self._skills is None:
                raise RuntimeError("Skills service unavailable")
            allowed = None if "*" in context.allowed_skills else list(context.allowed_skills)
            return await self._skills.load_level1_instructions(
                str(arguments["skillId"]),
                allowed_skills=allowed,
                caller_agent_id=context.agent_id,
            )

        if capability_id == "knowledge.skills.read_reference":
            if self._skills is None:
                raise RuntimeError("Skills service unavailable")
            allowed = None if "*" in context.allowed_skills else list(context.allowed_skills)
            return await self._skills.load_level2_resource(
                str(arguments["skillId"]),
                str(arguments["relPath"]),
                allowed_skills=allowed,
            )

        raise KeyError(f"Unknown knowledge capability '{capability_id}'")

    async def cancel(self, invocation_id: str) -> None:
        return None

    async def shutdown(self) -> None:
        return None
