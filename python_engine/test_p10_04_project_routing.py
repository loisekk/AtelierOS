"""P10-04 Atlas NL project discovery, ambiguity resolution, and workspace routing tests."""

from __future__ import annotations

import os
import sys
import unittest
from typing import Any

PY_DIR = os.path.dirname(os.path.abspath(__file__))
if PY_DIR not in sys.path:
    sys.path.insert(0, PY_DIR)

from ceo_orchestrator import CeoOrchestrator, extract_project_query_intent  # noqa: E402
from delegation_service import DelegationService  # noqa: E402
from mailbox import MailboxService  # noqa: E402
from subagent_manager import SubagentManager  # noqa: E402
from test_voice_p7_07 import _VoiceStubSupervisor  # noqa: E402


class _ProjectStubSupervisor(_VoiceStubSupervisor):
    def __init__(self, ws: Any, mock_results: dict[str, dict[str, Any]]) -> None:
        super().__init__(ws)
        self.mock_results = mock_results
        self.scanned = False
        self.selected_paths: list[str] = []

    async def scan_approved_projects(self, **_kw: Any) -> dict[str, Any]:
        self.scanned = True
        return {"scannedDirs": 4, "foundProjects": 2}

    async def search_projects(self, query: str, limit: int = 8) -> dict[str, Any]:
        key = query.lower()
        for pat, res in self.mock_results.items():
            if pat in key:
                return res
        return {
            "status": "not_found",
            "query": query,
            "selected": None,
            "candidates": [],
            "reason": "No match",
        }

    async def select_project(self, canonical_path: str, *, mark_used: bool = True) -> dict[str, Any]:
        self.selected_paths.append(canonical_path)
        return {"canonicalPath": canonical_path}


class P10_04ProjectRoutingTests(unittest.IsolatedAsyncioTestCase):
    def test_extract_project_query_intent(self) -> None:
        self.assertEqual(extract_project_query_intent("Atlas, open AtelierOS on my Desktop."), ("AtelierOS Desktop", True))
        self.assertEqual(extract_project_query_intent("Go to my OpenML Flow project"), ("OpenML Flow", True))
        self.assertEqual(extract_project_query_intent("Find the project named Layerwise on Desktop"), ("Layerwise Desktop", True))
        self.assertEqual(extract_project_query_intent("Use the project I worked on yesterday"), ("yesterday", True))
        self.assertEqual(extract_project_query_intent("Run this coding task in Layerwise project: fix bug"), ("Layerwise", False))
        self.assertIsNone(extract_project_query_intent("Open the settings modal or inspect CI"))

    async def test_ambiguous_project_asks_clarification_before_dispatch(self) -> None:
        sup = _ProjectStubSupervisor(
            PY_DIR,
            {
                "openml": {
                    "status": "ambiguous",
                    "query": "OpenML Flow",
                    "selected": None,
                    "candidates": [
                        {"project": {"displayName": "OpenML Flow", "locationLabel": "Desktop / OpenML Flow", "canonicalPath": "C:\\Users\\test\\Desktop\\OpenML Flow"}, "confidence": 0.85},
                        {"project": {"displayName": "OpenML Flow V2", "locationLabel": "Documents / OpenML Flow V2", "canonicalPath": "C:\\Users\\test\\Documents\\OpenML Flow V2"}, "confidence": 0.82},
                    ],
                    "reason": "Multiple matches",
                }
            },
        )
        sub_mgr = SubagentManager(supervisor=sup)
        ceo = CeoOrchestrator(
            supervisor=sup,
            subagents=sub_mgr,
            delegation=DelegationService(supervisor=sup, subagents=sub_mgr, mailbox=MailboxService(sup)),
        )
        res = await ceo.handle_turn(message="Go to my OpenML Flow project", workspace_root=".")
        self.assertTrue(res.get("requiresProjectClarification"))
        self.assertFalse(res.get("delegated"))
        self.assertIn("OpenML Flow V2", res["reply"])

    async def test_confident_match_selects_canonical_project_and_updates_session(self) -> None:
        target = os.path.abspath(PY_DIR)
        sup = _ProjectStubSupervisor(
            target,
            {
                "layerwise": {
                    "status": "matched",
                    "query": "Layerwise Desktop",
                    "selected": {
                        "project": {
                            "id": "proj_1",
                            "displayName": "Layerwise",
                            "canonicalPath": target,
                            "locationLabel": "Desktop / Layerwise",
                            "projectType": "python",
                            "gitBranch": "main",
                        },
                        "confidence": 0.96,
                    },
                    "candidates": [],
                    "reason": "Resolved Layerwise",
                }
            },
        )
        sub_mgr = SubagentManager(supervisor=sup)
        ceo = CeoOrchestrator(
            supervisor=sup,
            subagents=sub_mgr,
            delegation=DelegationService(supervisor=sup, subagents=sub_mgr, mailbox=MailboxService(sup)),
        )
        res = await ceo.handle_turn(message="Find the project named Layerwise on Desktop", workspace_root=".")
        self.assertEqual(sup.selected_paths, [target])
        self.assertEqual(res["resolvedProject"]["displayName"], "Layerwise")
        self.assertIn("Desktop / Layerwise", res["reply"])


if __name__ == "__main__":
    unittest.main()

