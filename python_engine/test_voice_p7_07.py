"""Phase 7 CEO Voice Interaction Pipeline Tests (P7-07)."""

from __future__ import annotations

import base64
import json
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

ENGINE_DIR = Path(__file__).resolve().parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from ceo_orchestrator import CeoOrchestrator  # noqa: E402
from delegation_service import DelegationService  # noqa: E402
from subagent_manager import GatewayLlmSubagentProvider, SubagentManager  # noqa: E402
from voice_service import SttResult, TtsResult, VoiceInteractionService  # noqa: E402


class _VoiceStubSupervisor:
    def __init__(self, ws: Path) -> None:
        self.ws = ws
        self.hierarchies: dict[str, dict[str, Any]] = {}
        self.agents: dict[str, dict[str, Any]] = {}
        self.activations: dict[str, dict[str, Any]] = {}
        self.tasks: dict[str, dict[str, Any]] = {}
        self.team_meta: dict[str, dict[str, Any]] = {}
        self.leases: dict[str, dict[str, Any]] = {}
        self.messages: list[dict[str, Any]] = []
        self.events: list[dict[str, Any]] = []
        self.usage: list[dict[str, Any]] = []
        self.profiles = {
            "reviewer": {
                "id": "reviewer",
                "name": "reviewer",
                "displayRole": "Reviewer",
                "instructions": "Review backend safely.",
                "defaultAdapter": "gateway_api",
                "allowedMemoryScopesJson": "[\"project\"]",
                "allowedSkillsJson": "[]",
                "capabilityProfileJson": "{}",
                "workspacePolicyJson": "{}",
                "approvalPolicy": "read_only",
                "budgetProfileJson": "{\"maxTokens\":10000}",
                "enabled": True,
            },
            "researcher": {
                "id": "researcher",
                "name": "researcher",
                "displayRole": "Researcher",
                "instructions": "Inspect architecture.",
                "defaultAdapter": "gateway_api",
                "allowedMemoryScopesJson": "[\"project\"]",
                "allowedSkillsJson": "[]",
                "capabilityProfileJson": "{}",
                "workspacePolicyJson": "{}",
                "approvalPolicy": "read_only",
                "budgetProfileJson": "{\"maxTokens\":10000}",
                "enabled": True,
            },
        }

    async def canonicalize_workspace(self, ws: str, target_path: str | None = None) -> dict[str, Any]:
        return {"workspaceRoot": str(self.ws)}

    async def db_seed_role_profiles(self) -> list[dict[str, Any]]:
        return list(self.profiles.values())

    async def db_get_role_profile(self, pid: str) -> dict[str, Any] | None:
        return self.profiles.get(pid)

    async def db_ensure_root_ceo(self, payload: dict[str, Any]) -> dict[str, Any]:
        cid = payload.get("preferredId") or "agent-ceo-root"
        if cid not in self.hierarchies:
            self.hierarchies[cid] = {
                "agentId": cid,
                "displayName": "Atelier CEO",
                "role": "ceo",
                "runtimeAdapter": "gateway_api",
                "workspaceRoot": str(self.ws),
                "state": "ready",
                "isRoot": True,
                "parentAgentId": None,
                "rootAgentId": cid,
                "depth": 0,
                "delegationPolicyJson": "{\"enabled\":true,\"maxSpawnDepth\":1,\"maxConcurrentChildren\":2}",
                "usageBudgetJson": "{}",
            }
        return dict(self.hierarchies[cid])

    async def db_get_agent_hierarchy(self, agent_id: str) -> dict[str, Any] | None:
        h = self.hierarchies.get(agent_id)
        return dict(h) if h else None

    async def db_set_agent_hierarchy(self, payload: dict[str, Any]) -> dict[str, Any]:
        aid = payload["agentId"]
        cur = dict(self.hierarchies.get(aid) or {"agentId": aid})
        cur.update(payload)
        self.hierarchies[aid] = cur
        return dict(cur)

    async def db_upsert_agent(self, agent: dict[str, Any]) -> dict[str, Any]:
        self.agents[agent["id"]] = dict(agent)
        if agent["id"] not in self.hierarchies:
            self.hierarchies[agent["id"]] = {"agentId": agent["id"], "rootAgentId": "agent-ceo-root", "depth": 1}
        return dict(agent)

    async def db_create_subagent_activation(self, payload: dict[str, Any]) -> dict[str, Any]:
        aid = payload.get("activationId") or f"act-{len(self.activations)+1}"
        rec = {**payload, "activationId": aid, "rootAgentId": "agent-ceo-root", "depth": 1, "status": "queued"}
        self.activations[aid] = rec
        return {"ok": True, "activation": dict(rec), "deduplicated": False}

    async def db_get_subagent_activation(self, aid: str) -> dict[str, Any] | None:
        return dict(self.activations[aid]) if aid in self.activations else None

    async def db_list_subagent_activations(self, **kwargs: Any) -> list[dict[str, Any]]:
        return [dict(a) for a in self.activations.values()]

    async def db_transition_subagent_activation(self, payload: dict[str, Any]) -> dict[str, Any]:
        rec = self.activations[payload["activationId"]]
        rec["status"] = payload["nextStatus"]
        for k in ("exitReason", "resultJson", "usageJson"):
            if payload.get(k) is not None:
                rec[k] = payload[k]
        return dict(rec)

    async def db_heartbeat_subagent_activation(self, aid: str) -> dict[str, Any]:
        return dict(self.activations[aid])

    async def db_upsert_task(self, t: dict[str, Any]) -> dict[str, Any]:
        self.tasks[t["id"]] = dict(t)
        self.team_meta[t["id"]] = {"taskId": t["id"], "revision": 1, "status": t["status"]}
        return dict(t)

    async def db_get_task(self, tid: str) -> dict[str, Any] | None:
        return dict(self.tasks[tid]) if tid in self.tasks else None

    async def db_list_tasks(self, limit: int = 200) -> list[dict[str, Any]]:
        return [dict(t) for t in self.tasks.values()]

    async def db_transition_task(self, tid: str, next_status: str, **kwargs: Any) -> dict[str, Any]:
        self.tasks[tid]["status"] = next_status
        return dict(self.tasks[tid])

    async def db_get_team_task_meta(self, tid: str) -> dict[str, Any] | None:
        return dict(self.team_meta[tid]) if tid in self.team_meta else None

    async def db_update_team_task_meta(self, payload: dict[str, Any]) -> dict[str, Any]:
        tid = payload["taskId"]
        m = dict(self.team_meta[tid])
        m.update({k: v for k, v in payload.items() if v is not None})
        m["revision"] += 1
        self.team_meta[tid] = m
        return dict(m)

    async def db_claim_task(self, payload: dict[str, Any]) -> dict[str, Any]:
        m = self.team_meta[payload["taskId"]]
        m["claimedByActivationId"] = payload["activationId"]
        m["revision"] += 1
        return dict(m)

    async def db_release_task_claim(self, tid: str, aid: str) -> dict[str, Any]:
        return dict(self.team_meta[tid])

    async def db_acquire_workspace_lease(self, p: dict[str, Any]) -> dict[str, Any]:
        return {**p, "id": f"l-{len(self.leases)+1}", "status": "active"}

    async def db_release_workspace_lease(self, lid: str, next_status: str | None = None) -> dict[str, Any]:
        return {"id": lid, "status": next_status or "released"}

    async def db_send_agent_message(self, p: dict[str, Any]) -> dict[str, Any]:
        m = {**p, "id": f"m-{len(self.messages)+1}", "deliveryState": "pending"}
        self.messages.append(m)
        return {"ok": True, "message": dict(m), "deduplicated": False}

    async def db_list_agent_messages(self, **kwargs: Any) -> list[dict[str, Any]]:
        return [dict(m) for m in self.messages]

    async def db_record_usage(self, p: dict[str, Any]) -> dict[str, Any]:
        self.usage.append(dict(p))
        return dict(p)

    async def db_append_event(self, ev: dict[str, Any]) -> dict[str, Any]:
        self.events.append(dict(ev))
        return {"inserted": True}


class _MockStt:
    def __init__(self, text_out: str, lang_out: str = "hi") -> None:
        self.text_out = text_out
        self.lang_out = lang_out

    async def transcribe(self, **kwargs: Any) -> SttResult:
        return SttResult(
            text=self.text_out,
            language=self.lang_out,
            provider_id=kwargs["provider_id"],
            model="whisper-1",
            duration_s=2.4,
            cost_usd=0.0002,
        )


class _MockTts:
    def __init__(self, should_fail: bool = False) -> None:
        self.should_fail = should_fail

    async def synthesize(self, **kwargs: Any) -> TtsResult:
        if self.should_fail:
            raise RuntimeError("TTS upstream timeout")
        return TtsResult(
            audio_base64=base64.b64encode(b"ID3_FAKE_MP3_BYTES").decode("ascii"),
            mime_type="audio/mpeg",
            provider_id=kwargs["provider_id"],
            model="tts-1",
            voice="alloy",
            fallback_browser_tts=False,
            char_count=len(kwargs["text"]),
            cost_usd=0.0003,
        )


class VoiceInteractionTests(unittest.IsolatedAsyncioTestCase):
    async def test_voice_pipeline_delegation_code_switch_privacy_and_usage(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            sup = _VoiceStubSupervisor(Path(td))

            async def _ceo_model(req: Any) -> dict[str, Any]:
                sys_p = str(req.messages[0]["content"])
                if "Decompose the user's request" in sys_p:
                    return {
                        "content": json.dumps([
                            {"spec_id": "be", "title": "Audit backend", "objective": "Audit backend routes", "role_profile_id": "reviewer", "read_only": True}
                        ]),
                        "usage": {"prompt_tokens": 40, "completion_tokens": 30, "total_tokens": 70},
                    }
                if "synthesizing verified subagent" in sys_p:
                    return {
                        "content": "Backend audit done: routes verified cleanly.",
                        "usage": {"prompt_tokens": 50, "completion_tokens": 25, "total_tokens": 75},
                    }
                if "central AtelierOS CEO" in sys_p:
                    return {
                        "content": "Cannot delete directory without explicit approval.",
                        "usage": {"total_tokens": 40},
                    }
                return {
                    "content": json.dumps({
                        "status": "completed",
                        "summary": "Backend routes checked.",
                        "artifacts": [],
                        "files_changed": [],
                        "tests": [],
                        "evidence": ["verified main.py routes"],
                        "blockers": [],
                        "risk_notes": [],
                        "usage": {},
                    }),
                    "usage": {"prompt_tokens": 30, "completion_tokens": 20, "total_tokens": 50},
                }

            sub_mgr = SubagentManager(supervisor=sup)
            sub_mgr.register_provider(GatewayLlmSubagentProvider(completion_fn=_ceo_model, default_provider_id="openai"))
            ceo_orch = CeoOrchestrator(
                supervisor=sup,
                subagents=sub_mgr,
                delegation=DelegationService(supervisor=sup, subagents=sub_mgr),
                completion_fn=_ceo_model,
            )

            stt = _MockStt("Please backend ka audit delegate karo ek agent ko in AtelierOS", lang_out="hi-en")
            tts = _MockTts(should_fail=False)
            voice = VoiceInteractionService(supervisor=sup, ceo_orchestrator=ceo_orch, stt_provider=stt, tts_provider=tts)

            fake_audio = base64.b64encode(b"RAW_WEBM_AUDIO_SHOULD_NOT_BE_SAVED").decode("ascii")
            res = await voice.handle_voice_turn(
                workspace_root=td,
                audio_base64=fake_audio,
                language_hint="hi-en",
                stt_provider_id="openai",
                ceo_provider_id="openai",
                tts_provider_id="openai",
                persist_transcript=False,
            )

            self.assertEqual(res["language"], "hi-en")
            self.assertTrue(res["ceo"]["delegated"])
            self.assertFalse(res["rawAudioPersisted"])
            self.assertFalse(res["transcriptPersisted"])
            self.assertEqual(res["tts"]["audioBase64"], base64.b64encode(b"ID3_FAKE_MP3_BYTES").decode("ascii"))
            self.assertIn("Backend audit done", res["reply"])

            # Verify raw audio NEVER leaked into events or transcript DB when persist_transcript=False
            serialized_events = json.dumps(sup.events)
            self.assertNotIn("RAW_WEBM_AUDIO", serialized_events)
            self.assertIn("[redacted_by_retention_policy]", serialized_events)

            # Verify separate usage attribution across voice_stt, gateway_api, subagent_run, voice_tts
            sources = {u["sourceKind"] for u in sup.usage}
            self.assertEqual(sources, {"voice_stt", "gateway_api", "subagent_run", "voice_tts"})

            # Destructive voice request respects normal approvals + TTS failure falls back cleanly
            voice_fallback = VoiceInteractionService(
                supervisor=sup, ceo_orchestrator=ceo_orch, stt_provider=stt, tts_provider=_MockTts(should_fail=True)
            )
            res_del = await voice_fallback.handle_voice_turn(
                workspace_root=td,
                transcript_text="Delete this directory immediately",
                tts_provider_id="openai",
            )
            self.assertTrue(res_del["ceo"]["approvalRequired"])
            self.assertTrue(res_del["tts"]["fallbackBrowserTts"])
            self.assertIsNone(res_del["tts"]["audioBase64"])


if __name__ == "__main__":
    unittest.main()
