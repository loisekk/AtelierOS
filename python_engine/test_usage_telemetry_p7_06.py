"""Phase 7 Provider-Neutral Usage, Token & Quota Telemetry Tests (P7-06)."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path
from typing import Any

ENGINE_DIR = Path(__file__).resolve().parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from usage_telemetry import (  # noqa: E402
    AntigravityUsageProvider,
    ClaudeCodeUsageProvider,
    CodexUsageProvider,
    GeminiCliUsageProvider,
    OpenCodeUsageProvider,
    UsageTelemetryService,
)


class _UsageStubSupervisor:
    def __init__(self) -> None:
        self.snapshots: dict[str, dict[str, Any]] = {}
        self.ledger: list[dict[str, Any]] = [
            {
                "id": "usg-1",
                "sourceKind": "gateway_api",
                "providerId": "openai",
                "model": "gpt-4.1-mini",
                "inputTokens": 400,
                "outputTokens": 120,
                "reasoningTokens": 30,
                "cachedTokens": 100,
                "cacheWriteTokens": 0,
                "totalTokens": 550,
                "costUsd": 0.0025,
                "billingSource": "provider_reported",
                "estimated": False,
            },
            {
                "id": "usg-2",
                "sourceKind": "voice_stt",
                "providerId": "openai",
                "model": "gpt-4o-mini-transcribe",
                "inputTokens": None,
                "outputTokens": None,
                "totalTokens": None,
                "costUsd": 0.001,
                "billingSource": "pricing_table_estimate",
                "estimated": True,
            },
        ]
        self.trees: list[dict[str, Any]] = [
            {
                "sessionId": "term-user-1",
                "adapterId": "shell",
                "executionMode": "user_terminal",
                "detectedCli": "my-custom-agent",
                "rootPid": 4242,
                "totalRssBytes": 85_000_000,
                "state": "running",
            },
            {
                "sessionId": "term-agy-1",
                "adapterId": "shell",
                "executionMode": "user_terminal",
                "detectedCli": "agy",
                "rootPid": 5555,
                "totalRssBytes": 120_000_000,
                "state": "running",
            },
        ]

    async def db_upsert_cli_quota_snapshot(self, payload: dict[str, Any]) -> dict[str, Any]:
        self.snapshots[payload["providerKey"]] = dict(payload)
        return dict(payload)

    async def db_list_cli_quota_snapshots(self) -> list[dict[str, Any]]:
        return list(self.snapshots.values())

    async def db_list_usage_ledger(self, **kwargs: Any) -> list[dict[str, Any]]:
        return list(self.ledger)

    async def list_process_trees(self) -> list[dict[str, Any]]:
        return list(self.trees)


class UsageTelemetryTests(unittest.IsolatedAsyncioTestCase):
    async def test_antigravity_and_opencode_providers_attribute_sources_honestly(self) -> None:
        calls: list[list[str]] = []

        async def _fake_runner(argv: list[str], timeout_s: float) -> tuple[int, str, str]:
            calls.append(argv)
            if argv == ["agy", "--version"]:
                return 0, "1.5.30", ""
            if argv == ["agy", "usage", "--json"]:
                return 0, json.dumps({
                    "status": "SUCCESS",
                    "command": {
                        "data": {
                            "groups": [
                                {
                                    "name": "Gemini Pro",
                                    "buckets": [
                                        {
                                            "id": "gpro",
                                            "name": "Gemini 2.5 Pro",
                                            "window": "5h",
                                            "remaining_fraction": 0.68,
                                            "reset_time": "2026-12-16T00:00:00Z",
                                        }
                                    ],
                                }
                            ]
                        }
                    },
                }), ""
            if argv == ["opencode", "--version"]:
                return 0, "1.19.6", ""
            if argv == ["opencode", "session", "list", "--format", "json", "-n", "10"]:
                return 0, json.dumps([
                    {
                        "id": "ses-oc-1",
                        "model": "anthropic/claude-sonnet-4",
                        "usage": {"input": 1200, "output": 300, "reasoning": 50, "cacheRead": 200},
                        "cost": 0.014,
                    }
                ]), ""
            if argv == ["claude", "--version"]:
                return 0, "2.1.220 (Claude Code)", ""
            if argv == ["codex", "--version"]:
                return 0, "codex-cli 0.177.4", ""
            if argv == ["gemini", "--version"]:
                return 127, "", "gemini not found"
            return 1, "", "unsupported"

        sup = _UsageStubSupervisor()
        svc = UsageTelemetryService(
            supervisor=sup,
            providers=[
                AntigravityUsageProvider(runner=_fake_runner),
                OpenCodeUsageProvider(runner=_fake_runner),
                ClaudeCodeUsageProvider(runner=_fake_runner),
                CodexUsageProvider(runner=_fake_runner),
                GeminiCliUsageProvider(runner=_fake_runner),
            ],
            cooldown_s=30.0,
        )

        ref1 = await svc.refresh_all(force=False)
        self.assertFalse(ref1["cached"])
        agy = ref1["providers"]["agy"]
        self.assertTrue(agy["accountQuota"]["available"])
        self.assertAlmostEqual(agy["accountQuota"]["remainingFraction"], 0.68)
        self.assertEqual(agy["accountQuota"]["resetAt"], "2026-12-16T00:00:00Z")
        # agy does not expose session tokens
        self.assertIsNone(agy["sessionConsumption"]["totalTokens"])

        oc = ref1["providers"]["opencode"]
        self.assertEqual(oc["sessionConsumption"]["inputTokens"], 1200)
        self.assertEqual(oc["sessionConsumption"]["reasoningTokens"], 50)
        self.assertEqual(oc["sessionConsumption"]["cachedTokens"], 200)
        self.assertEqual(oc["sessionConsumption"]["totalTokens"], 1550)
        self.assertFalse(oc["accountQuota"]["available"])
        self.assertEqual(oc["accountQuota"]["remainingLabel"], "Unknown")

        # Claude, Codex, Gemini never fabricate plan quotas or scrape credentials
        self.assertEqual(ref1["providers"]["claude"]["accountQuota"]["remainingLabel"], "Unknown")
        self.assertEqual(ref1["providers"]["codex"]["accountQuota"]["remainingLabel"], "Unknown")
        self.assertEqual(ref1["providers"]["gemini_cli"]["freshnessStatus"], "unavailable")

        # Rate-limited cache returns cached=True without re-invoking subprocesses
        n_calls = len(calls)
        ref2 = await svc.refresh_all(force=False)
        self.assertTrue(ref2["cached"])
        self.assertEqual(len(calls), n_calls)

        # Summary separates Gateway consumption, local budget, and unknown custom CLI executable
        summary = await svc.get_summary(local_budget_usd=5.0)
        gw = summary["gatewayUsage"]
        self.assertEqual(gw["totalTokens"], 550)
        self.assertEqual(gw["reasoningTokens"], 30)
        self.assertEqual(gw["cachedTokens"], 100)
        self.assertAlmostEqual(gw["reportedSpendUsd"], 0.0025)
        self.assertAlmostEqual(gw["estimatedSpendUsd"], 0.001)
        self.assertEqual(gw["accountCreditsRemaining"], "Unknown")
        self.assertAlmostEqual(summary["localBudget"]["remainingUsd"], 4.9965)

        terms = {t["sessionId"]: t for t in summary["activeTerminals"]}
        self.assertEqual(terms["term-user-1"]["tokenUsage"]["status"], "Unknown")
        self.assertEqual(terms["term-user-1"]["accountQuota"]["remainingLabel"], "Unknown")
        self.assertEqual(terms["term-user-1"]["executionModeLabel"], "User Terminal (Mode A)")
        self.assertTrue(terms["term-agy-1"]["accountQuota"]["available"])


if __name__ == "__main__":
    unittest.main()
