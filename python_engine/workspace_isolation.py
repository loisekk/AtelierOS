"""Phase 7 Safe Workspace & Windows Git Worktree Isolation."""

from __future__ import annotations

from dataclasses import dataclass, field
import json
import os
from pathlib import Path
from typing import Any

from policy import canonicalize_workspace_root, resolve_within_workspace
from supervisor_client import SupervisorClientProtocol
from verifier import _run_argv_bounded


@dataclass(frozen=True)
class GitRepoStatus:
    is_git_repo: bool
    branch: str | None = None
    head_sha: str | None = None
    dirty: bool = False
    dirty_files: tuple[str, ...] = ()
    untracked_files: tuple[str, ...] = ()


@dataclass
class PreparedWorkspace:
    lease_id: str
    workspace_root: str
    effective_workspace: str
    lease_mode: str  # read_only_shared | worktree_isolated | scoped_write | exclusive_write
    worktree_path: str | None = None
    branch_name: str | None = None
    write_scope: list[str] = field(default_factory=list)
    dirty_repo_protected: bool = False


def validate_write_scopes(workspace_root: str, raw_scopes: list[str]) -> list[str]:
    """Ensure every write-scope entry resolves inside workspace_root without traversal/junction escape."""
    canon_ws = canonicalize_workspace_root(workspace_root)
    rel_scopes: list[str] = []
    for raw in raw_scopes:
        item = str(raw or "").strip()
        if not item:
            continue
        resolved, inside = resolve_within_workspace(canon_ws, item)
        if not inside:
            raise ValueError(f"Write scope path '{item}' escapes canonical workspace '{canon_ws}'")
        rel = os.path.relpath(resolved, canon_ws).replace("\\", "/")
        if rel == "..":
            raise ValueError(f"Write scope path '{item}' escapes workspace root")
        rel_scopes.append("." if rel == "." else rel)
    return list(dict.fromkeys(rel_scopes))


async def inspect_git_repo(workspace_root: str) -> GitRepoStatus:
    canon_ws = canonicalize_workspace_root(workspace_root)
    rc, out = await _run_argv_bounded(["git", "rev-parse", "--is-inside-work-tree"], canon_ws, 8.0)
    if rc != 0 or out.strip().lower() != "true":
        return GitRepoStatus(is_git_repo=False)

    rc_head, head_out = await _run_argv_bounded(["git", "rev-parse", "HEAD"], canon_ws, 8.0)
    head_sha = head_out.strip() if rc_head == 0 and head_out.strip() else None

    rc_br, br_out = await _run_argv_bounded(["git", "symbolic-ref", "--short", "HEAD"], canon_ws, 8.0)
    branch = br_out.strip() if rc_br == 0 and br_out.strip() else "HEAD"

    rc_st, st_out = await _run_argv_bounded(["git", "status", "--porcelain=v1"], canon_ws, 10.0)
    dirty_files: list[str] = []
    untracked: list[str] = []
    if rc_st == 0:
        for line in st_out.splitlines():
            if len(line) < 4:
                continue
            code = line[:2]
            rel_path = line[3:].strip()
            if code == "??":
                untracked.append(rel_path)
            else:
                dirty_files.append(rel_path)

    return GitRepoStatus(
        is_git_repo=True,
        branch=branch,
        head_sha=head_sha,
        dirty=bool(dirty_files or untracked),
        dirty_files=tuple(dirty_files),
        untracked_files=tuple(untracked),
    )


class WorkspaceIsolationManager:
    """Manages leases, Windows Git worktree isolation, dirty-tree protection & patch inspection."""

    def __init__(self, supervisor: SupervisorClientProtocol) -> None:
        self._sup = supervisor

    async def prepare_workspace(
        self,
        *,
        workspace_root: str,
        agent_id: str,
        activation_id: str,
        task_id: str | None = None,
        read_only: bool = True,
        prefer_worktree: bool = True,
        write_scope: list[str] | None = None,
        worktree_base_dir: str | None = None,
        persist_activation_id: bool = True,
    ) -> PreparedWorkspace:
        canon_info = await self._sup.canonicalize_workspace(workspace_root)
        canon_ws = str(canon_info["workspaceRoot"])
        db_activation_id = activation_id if persist_activation_id else None

        if read_only:
            lease = await self._sup.db_acquire_workspace_lease(
                {
                    "workspaceRoot": canon_ws,
                    "activationId": db_activation_id,
                    "agentId": agent_id,
                    "taskId": task_id,
                    "leaseMode": "read_only_shared",
                    "writeScopeJson": "[]",
                }
            )
            return PreparedWorkspace(
                lease_id=str(lease["id"]),
                workspace_root=canon_ws,
                effective_workspace=canon_ws,
                lease_mode="read_only_shared",
            )

        clean_scopes = validate_write_scopes(canon_ws, list(write_scope or []))
        git_state = await inspect_git_repo(canon_ws)

        # Prefer isolated Git worktree ONLY when repository is clean and has a committed HEAD.
        # If uncommitted user changes or untracked assets exist, NEVER discard or silently copy them:
        # fall back cleanly to scoped_write or exclusive_write lease.
        if prefer_worktree and git_state.is_git_repo and not git_state.dirty and git_state.head_sha:
            safe_suffix = "".join(c if (c.isalnum() or c in "-_") else "-" for c in activation_id)[:24]
            if worktree_base_dir:
                base_path = Path(canonicalize_workspace_root(worktree_base_dir))
            else:
                ws_path = Path(canon_ws)
                base_path = ws_path.parent / ".atelier-worktrees" / ws_path.name
            base_path.mkdir(parents=True, exist_ok=True)
            wt_path = str(base_path / safe_suffix)
            branch_name = f"atelier-wt/{safe_suffix}"

            # Check existing locked/registered worktrees before creating
            rc_list, list_out = await _run_argv_bounded(["git", "worktree", "list", "--porcelain"], canon_ws, 8.0)
            already_listed = rc_list == 0 and os.path.normpath(wt_path).lower() in list_out.lower()
            if not already_listed:
                rc_add, add_out = await _run_argv_bounded(
                    ["git", "worktree", "add", "-b", branch_name, wt_path, git_state.head_sha],
                    canon_ws,
                    20.0,
                )
                if rc_add != 0:
                    raise RuntimeError(f"Failed creating isolated git worktree '{wt_path}': {add_out}")

            wt_canon = canonicalize_workspace_root(wt_path)
            try:
                lease = await self._sup.db_acquire_workspace_lease(
                    {
                        "workspaceRoot": canon_ws,
                        "worktreePath": wt_canon,
                        "branchName": branch_name,
                        "activationId": db_activation_id,
                        "agentId": agent_id,
                        "taskId": task_id,
                        "leaseMode": "worktree_isolated",
                        "writeScopeJson": json.dumps(clean_scopes),
                    }
                )
            except Exception:
                await _run_argv_bounded(["git", "worktree", "remove", wt_canon], canon_ws, 15.0)
                raise

            return PreparedWorkspace(
                lease_id=str(lease["id"]),
                workspace_root=canon_ws,
                effective_workspace=wt_canon,
                lease_mode="worktree_isolated",
                worktree_path=wt_canon,
                branch_name=branch_name,
                write_scope=clean_scopes,
                dirty_repo_protected=False,
            )

        # Dirty working tree or non-git workspace: protect user changes via explicit lease
        lease_mode = "scoped_write" if clean_scopes else "exclusive_write"
        lease = await self._sup.db_acquire_workspace_lease(
            {
                "workspaceRoot": canon_ws,
                "activationId": db_activation_id,
                "agentId": agent_id,
                "taskId": task_id,
                "leaseMode": lease_mode,
                "writeScopeJson": json.dumps(clean_scopes),
            }
        )
        return PreparedWorkspace(
            lease_id=str(lease["id"]),
            workspace_root=canon_ws,
            effective_workspace=canon_ws,
            lease_mode=lease_mode,
            write_scope=clean_scopes,
            dirty_repo_protected=git_state.dirty,
        )

    async def inspect_changes(self, prepared: PreparedWorkspace) -> dict[str, Any]:
        """Inspect diff and conflict state without merging or committing."""
        ws = prepared.effective_workspace
        git_state = await inspect_git_repo(ws)
        if not git_state.is_git_repo:
            return {"isGitRepo": False, "dirty": False, "changedFiles": [], "diffStat": ""}

        rc_stat, stat_out = await _run_argv_bounded(["git", "diff", "--stat"], ws, 10.0)
        rc_names, names_out = await _run_argv_bounded(["git", "diff", "--name-only"], ws, 10.0)
        changed = list(git_state.dirty_files) + list(git_state.untracked_files)
        if rc_names == 0:
            for n in names_out.splitlines():
                if n.strip() and n.strip() not in changed:
                    changed.append(n.strip())

        # Compare against main workspace changes if isolated worktree
        overlapping_user_changes: list[str] = []
        if prepared.worktree_path and prepared.effective_workspace != prepared.workspace_root:
            base_state = await inspect_git_repo(prepared.workspace_root)
            base_dirty = set(base_state.dirty_files) | set(base_state.untracked_files)
            overlapping_user_changes = [f for f in changed if f in base_dirty]

        return {
            "isGitRepo": True,
            "workspaceRoot": prepared.workspace_root,
            "effectiveWorkspace": prepared.effective_workspace,
            "branchName": prepared.branch_name or git_state.branch,
            "dirty": git_state.dirty or bool(changed),
            "changedFiles": changed,
            "diffStat": stat_out.strip() if rc_stat == 0 else "",
            "overlappingBaseDirtyFiles": overlapping_user_changes,
            "requiresUserReview": bool(changed),
        }

    async def release_workspace(
        self,
        prepared: PreparedWorkspace,
        *,
        remove_clean_worktree: bool = True,
        force_remove_worktree: bool = False,
        delete_branch_if_empty: bool = True,
    ) -> dict[str, Any]:
        released_lease = await self._sup.db_release_workspace_lease(prepared.lease_id, "released")
        worktree_removed = False
        worktree_kept_reason: str | None = None

        if prepared.worktree_path:
            wt_state = await inspect_git_repo(prepared.worktree_path)
            is_locked = False
            rc_list, list_out = await _run_argv_bounded(
                ["git", "worktree", "list", "--porcelain"], prepared.workspace_root, 8.0
            )
            if rc_list == 0:
                norm_wt = os.path.normpath(prepared.worktree_path).lower()
                in_target = False
                for line in list_out.splitlines():
                    if line.startswith("worktree "):
                        in_target = norm_wt == os.path.normpath(line[9:].strip()).lower()
                    elif in_target and line.strip().startswith("locked"):
                        is_locked = True
                        break

            if is_locked:
                worktree_kept_reason = "locked"
            elif wt_state.dirty and not force_remove_worktree:
                worktree_kept_reason = "uncommitted_changes_preserved_for_review"
            elif remove_clean_worktree or force_remove_worktree:
                args = ["git", "worktree", "remove"]
                if force_remove_worktree:
                    args.append("--force")
                args.append(prepared.worktree_path)
                rc_rm, rm_out = await _run_argv_bounded(args, prepared.workspace_root, 15.0)
                worktree_removed = rc_rm == 0
                if not worktree_removed:
                    worktree_kept_reason = rm_out.strip()[:200]
                elif delete_branch_if_empty and prepared.branch_name and not wt_state.dirty:
                    await _run_argv_bounded(
                        ["git", "branch", "-d", prepared.branch_name], prepared.workspace_root, 8.0
                    )

        return {
            "lease": released_lease,
            "worktreeRemoved": worktree_removed,
            "worktreeKeptReason": worktree_kept_reason,
        }
