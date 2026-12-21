"""Phase 9 Independent Checker/Reviewer Workflow & Spatial Skill Tests."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
import sys
import tempfile
import unittest
from typing import Any

ENGINE_DIR = Path(__file__).resolve().parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from delegation_service import DelegationService  # noqa: E402
from mailbox import MailboxService  # noqa: E402
from skills_service import SkillsService, default_skill_roots  # noqa: E402
from subagent_manager import GatewayLlmSubagentProvider, SubagentManager  # noqa: E402
from team_board import TeamBoardService  # noqa: E402
from test_delegation_p7_03 import _FullPhase7StubSupervisor  # noqa: E402
from workspace_isolation import WorkspaceIsolationManager  # noqa: E402


class Phase9ReviewAndSkillTests(unittest.TestCase):
    def test_independent_checker_preserves_worker_output_and_requires_evidence(self) -> None:
        async def _run() -> None:
            with tempfile.TemporaryDirectory() as tmp:
                ws = Path(tmp)
                (ws / "auth.py").write_text("def check_exp(): return True\n", encoding="utf-8")
                sup = _FullPhase7StubSupervisor(ws)
                await sup.db_upsert_task(
                    {
                        "id": "task-worker-1",
                        "title": "Build auth validator",
                        "description": "Validate JWT claims and add unit tests.",
                        "acceptanceCriteria": "Reject expired tokens cleanly.",
                        "ownerAgentId": "agent-eng-1",
                        "status": "doing",
                        "priority": 2,
                        "resultSummary": "Original worker implemented expiry checks and tests.",
                        "artifactsJson": json.dumps(["auth.py", "test_auth.py"]),
                        "projectWorkspace": str(ws),
                    }
                )

                async def _mock_pass_with_evidence(req: Any) -> dict[str, Any]:
                    return {
                        "content": json.dumps(
                            {
                                "status": "completed",
                                "verdict": "PASS",
                                "summary": "Verified expiry validation in auth.py lines 12-40.",
                                "artifacts": ["auth.py"],
                                "files_changed": [],
                                "tests": [],
                                "evidence": ["auth.py verifies exp claim and raises AuthError"],
                                "blockers": [],
                                "risk_notes": [],
                                "usage": {},
                            }
                        ),
                        "usage": {"prompt_tokens": 90, "completion_tokens": 40, "total_tokens": 130},
                    }

                sub = SubagentManager(supervisor=sup)
                sub.register_provider(
                    GatewayLlmSubagentProvider(
                        completion_fn=_mock_pass_with_evidence,
                        default_provider_id="openai",
                    )
                )
                await sub.ensure_ceo(workspace_root=str(ws))
                delegation = DelegationService(
                    supervisor=sup,
                    subagents=sub,
                    team_board=TeamBoardService(supervisor=sup),
                    mailbox=MailboxService(sup),
                    workspaces=WorkspaceIsolationManager(sup),
                )

                res = await delegation.request_independent_review(
                    task_id="task-worker-1",
                    workspace_root=str(ws),
                )
                self.assertTrue(res["ok"])
                self.assertEqual(res["review"]["verdict"], "PASS")
                self.assertTrue(res["review"]["readOnly"])
                self.assertTrue(res["review"]["awaitsHumanApproval"])
                parent = await sup.db_get_task("task-worker-1")
                # Must hold at 'review' for human approval and preserve worker summary/owner!
                self.assertEqual(parent["status"], "review")
                self.assertEqual(parent["ownerAgentId"], "agent-eng-1")
                self.assertEqual(
                    parent["resultSummary"],
                    "Original worker implemented expiry checks and tests.",
                )
                child = await sup.db_get_task(res["review"]["reviewTaskId"])
                self.assertEqual(child.get("parentTaskId"), "task-worker-1")

                # Case 2: Checker rubber-stamps PASS with zero evidence -> downgraded to FAIL!
                async def _mock_rubber_stamp_pass(req: Any) -> dict[str, Any]:
                    return {
                        "content": json.dumps(
                            {
                                "status": "completed",
                                "verdict": "PASS",
                                "summary": "PASS looks fine.",
                                "artifacts": [],
                                "files_changed": [],
                                "tests": [],
                                "evidence": [],
                                "blockers": [],
                                "risk_notes": [],
                                "usage": {},
                            }
                        ),
                        "usage": {"prompt_tokens": 50, "completion_tokens": 20, "total_tokens": 70},
                    }

                sub2 = SubagentManager(supervisor=sup)
                sub2.register_provider(
                    GatewayLlmSubagentProvider(
                        completion_fn=_mock_rubber_stamp_pass,
                        default_provider_id="openai",
                    )
                )
                delegation2 = DelegationService(
                    supervisor=sup,
                    subagents=sub2,
                    team_board=TeamBoardService(supervisor=sup),
                    mailbox=MailboxService(sup),
                    workspaces=WorkspaceIsolationManager(sup),
                )
                res2 = await delegation2.request_independent_review(
                    task_id="task-worker-1",
                    workspace_root=str(ws),
                )
                self.assertEqual(res2["review"]["verdict"], "FAIL")
                self.assertTrue(res2["review"]["insufficientEvidence"])
                self.assertEqual(parent["status"], "review")

        asyncio.run(_run())

    def test_spatial_office_ui_builtin_skill_validates_without_scripts(self) -> None:
        svc = SkillsService(roots=default_skill_roots(ENGINE_DIR.parent))
        skills = asyncio.run(svc.discover_skills(persist=False))
        by_slug = {s.slug: s for s in skills}
        self.assertIn("spatial-office-ui", by_slug)
        spatial = by_slug["spatial-office-ui"]
        self.assertEqual(spatial.origin, "bundled")
        self.assertEqual(spatial.trust_state, "trusted")
        self.assertEqual(spatial.validation_status, "valid", msg=str(spatial.validation_errors))
        self.assertEqual(spatial.scripts, [])
        self.assertTrue(any("2d-3d-parity-checklist.md" in r for r in spatial.references))
        # Protected assets & existing 6 built-ins remain intact and valid
        expected_skills = [
            "presentation-pptx",
            "research-verification",
            "software-engineering",
            "technical-documentation",
            "testing-debugging",
            "ui-ux-design",
        ]
        # Local .agents/ skills are untracked and absent in clean CI checkouts.
        for local_slug in ("ponytail", "testsprite-verify"):
            if (ENGINE_DIR.parent / ".agents" / "skills" / local_slug).is_dir():
                expected_skills.append(local_slug)
        for expected in expected_skills:
            self.assertIn(expected, by_slug)
            self.assertEqual(by_slug[expected].validation_status, "valid")


if __name__ == "__main__":
    unittest.main()
