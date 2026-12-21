"""Phase 7 Safe Workspace & Windows Git Worktree Isolation Tests (P7-05)."""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

ENGINE_DIR = Path(__file__).resolve().parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from policy import canonicalize_workspace_root  # noqa: E402
from workspace_isolation import WorkspaceIsolationManager, inspect_git_repo, validate_write_scopes  # noqa: E402


class _LeaseStubSupervisor:
    def __init__(self) -> None:
        self.leases: dict[str, dict[str, Any]] = {}

    async def canonicalize_workspace(self, workspace_root: str, target_path: str | None = None) -> dict[str, Any]:
        return {"workspaceRoot": canonicalize_workspace_root(workspace_root)}

    async def db_acquire_workspace_lease(self, payload: dict[str, Any]) -> dict[str, Any]:
        mode = payload["leaseMode"]
        req_scope = set(eval(payload.get("writeScopeJson") or "[]")) if payload.get("writeScopeJson") else set()
        for existing in self.leases.values():
            if existing["status"] != "active":
                continue
            em = existing["leaseMode"]
            if mode == "exclusive_write" or em == "exclusive_write":
                raise RuntimeError("Conflict: Workspace exclusive write lock active")
            if mode == "scoped_write" and em == "scoped_write":
                ex_scope = set(eval(existing.get("writeScopeJson") or "[]"))
                if not req_scope or not ex_scope or any(
                    a == b or a.startswith(b + "/") or b.startswith(a + "/")
                    for a in req_scope
                    for b in ex_scope
                ):
                    raise RuntimeError("Conflict: Scoped write paths overlap")
        lid = f"lease-{len(self.leases)+1}"
        rec = {**payload, "id": lid, "status": "active"}
        self.leases[lid] = rec
        return dict(rec)

    async def db_release_workspace_lease(self, lease_id: str, next_status: str | None = None) -> dict[str, Any]:
        rec = self.leases[lease_id]
        rec["status"] = next_status or "released"
        return dict(rec)


def _git(cwd: Path, *args: str) -> str:
    proc = subprocess.run(["git", *args], cwd=str(cwd), capture_output=True, text=True, check=True)
    return proc.stdout.strip()


class WorkspaceIsolationTests(unittest.IsolatedAsyncioTestCase):
    async def test_git_worktree_dirty_tree_protection_and_patch_inspection(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            base = Path(td)
            repo = base / "repo"
            repo.mkdir()
            (repo / "src").mkdir()
            (repo / "src" / "app.py").write_text("print('v1')\n", encoding="utf-8")
            (repo / "src" / "auth.py").write_text("print('auth')\n", encoding="utf-8")
            _git(repo, "init")
            _git(repo, "config", "user.email", "atelier@example.com")
            _git(repo, "config", "user.name", "Atelier Test")
            _git(repo, "add", ".")
            _git(repo, "commit", "-m", "initial")

            sup = _LeaseStubSupervisor()
            mgr = WorkspaceIsolationManager(sup)

            # 1. Clean repo -> creates isolated Git worktree without touching main working tree
            prep_wt = await mgr.prepare_workspace(
                workspace_root=str(repo),
                agent_id="worker-1",
                activation_id="act-wt-1",
                read_only=False,
                prefer_worktree=True,
                write_scope=["src/app.py"],
                worktree_base_dir=str(base / "worktrees"),
            )
            self.assertEqual(prep_wt.lease_mode, "worktree_isolated")
            self.assertIsNotNone(prep_wt.worktree_path)
            self.assertNotEqual(prep_wt.effective_workspace.lower(), str(repo).lower())

            # Child modifies file only inside worktree
            wt_file = Path(prep_wt.effective_workspace) / "src" / "app.py"
            wt_file.write_text("print('v2')\n", encoding="utf-8")
            diff_info = await mgr.inspect_changes(prep_wt)
            self.assertTrue(diff_info["requiresUserReview"])
            self.assertIn("src/app.py", diff_info["changedFiles"])
            # Main repo untouched!
            self.assertEqual((repo / "src" / "app.py").read_text(encoding="utf-8"), "print('v1')\n")

            # Releasing WITHOUT force preserves uncommitted changes for user review
            rel_dirty = await mgr.release_workspace(prep_wt, force_remove_worktree=False)
            self.assertFalse(rel_dirty["worktreeRemoved"])
            self.assertEqual(rel_dirty["worktreeKeptReason"], "uncommitted_changes_preserved_for_review")
            # Explicit force cleanup removes cleanly
            rel_force = await mgr.release_workspace(prep_wt, force_remove_worktree=True)
            self.assertTrue(rel_force["worktreeRemoved"])

            # 2. Dirty working tree with uncommitted user changes -> NO silent discard; falls back to scoped_write leases
            (repo / "src" / "user_wip.txt").write_text("important user work\n", encoding="utf-8")
            git_st = await inspect_git_repo(str(repo))
            self.assertTrue(git_st.dirty)

            prep_scoped_a = await mgr.prepare_workspace(
                workspace_root=str(repo),
                agent_id="worker-a",
                activation_id="act-a",
                read_only=False,
                prefer_worktree=True,
                write_scope=["src/app.py"],
            )
            self.assertEqual(prep_scoped_a.lease_mode, "scoped_write")
            self.assertTrue(prep_scoped_a.dirty_repo_protected)

            # Disjoint write scope allowed concurrently
            prep_scoped_b = await mgr.prepare_workspace(
                workspace_root=str(repo),
                agent_id="worker-b",
                activation_id="act-b",
                read_only=False,
                write_scope=["src/auth.py"],
            )
            self.assertEqual(prep_scoped_b.lease_mode, "scoped_write")

            # Overlapping write scope blocked
            with self.assertRaises(RuntimeError):
                await mgr.prepare_workspace(
                    workspace_root=str(repo),
                    agent_id="worker-c",
                    activation_id="act-c",
                    read_only=False,
                    write_scope=["src"],
                )

            self.assertEqual((repo / "src" / "user_wip.txt").read_text(encoding="utf-8"), "important user work\n")

    def test_scope_path_traversal_and_escape_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            ws = Path(td) / "ws"
            ws.mkdir()
            (ws / "src").mkdir()
            outside = Path(td) / "outside_secret"
            outside.mkdir()

            self.assertEqual(validate_write_scopes(str(ws), ["src"]), ["src"])
            with self.assertRaises(ValueError):
                validate_write_scopes(str(ws), ["../outside_secret"])

            link_path = ws / "escape_link"
            try:
                os.symlink(str(outside), str(link_path), target_is_directory=True)
            except OSError:
                return
            with self.assertRaises(ValueError):
                validate_write_scopes(str(ws), ["escape_link/file.txt"])


if __name__ == "__main__":
    unittest.main()
