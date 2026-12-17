"""Phase 7 CEO Voice Interaction Pipeline (Chained STT -> CEO -> TTS + Optional Realtime Seam)."""

from __future__ import annotations

import asyncio
import base64
from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
from typing import Any, Awaitable, Callable, Protocol
import uuid

import httpx

from endpoint_security import validate_endpoint_url
from gateway_types import PROVIDER_CATALOG, redact_secrets
from supervisor_client import SupervisorClientProtocol

VOICE_STATES = frozenset(
    {
        "idle",
        "requesting_microphone",
        "listening",
        "transcribing",
        "thinking",
        "delegating",
        "speaking",
        "interrupted",
        "error",
    }
)

DEFAULT_TECH_VOCABULARY_HINTS = (
    "AtelierOS, CEO agent, ConPTY, SQLite, Rust, Tauri, LangGraph, OpenCode, Claude, Codex, Antigravity"
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


@dataclass
class SttResult:
    text: str
    language: str | None = None
    provider_id: str = "browser_webspeech"
    model: str | None = None
    duration_s: float | None = None
    cost_usd: float | None = None
    estimated: bool = False


@dataclass
class TtsResult:
    audio_base64: str | None
    mime_type: str | None
    provider_id: str
    model: str | None = None
    voice: str | None = None
    fallback_browser_tts: bool = False
    char_count: int = 0
    cost_usd: float | None = None
    error: str | None = None


class SpeechToTextProvider(Protocol):
    async def transcribe(
        self,
        *,
        audio_bytes: bytes,
        mime_type: str,
        provider_id: str,
        model: str | None,
        language_hint: str | None,
        prompt_hints: str | None,
    ) -> SttResult: ...


class TextToSpeechProvider(Protocol):
    async def synthesize(
        self,
        *,
        text: str,
        provider_id: str,
        model: str | None,
        voice: str | None,
        response_format: str = "mp3",
    ) -> TtsResult: ...


class RealtimeVoiceProvider(Protocol):
    """Optional WebRTC / WebSocket Realtime Speech-to-Speech seam."""

    async def create_ephemeral_session(
        self, *, provider_id: str, model: str, voice: str = "alloy"
    ) -> dict[str, Any]: ...


class OpenAiCompatSttProvider:
    """Chained Speech-to-Text via explicitly configured OpenAI/Groq/Local-Whisper endpoint."""

    def __init__(
        self,
        *,
        provider_registry: Any,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self._registry = provider_registry
        self._http = http_client

    async def transcribe(
        self,
        *,
        audio_bytes: bytes,
        mime_type: str,
        provider_id: str,
        model: str | None,
        language_hint: str | None,
        prompt_hints: str | None,
    ) -> SttResult:
        cfg = self._registry.get_provider(provider_id)
        if cfg is None or not cfg.enabled:
            raise RuntimeError(f"STT provider '{provider_id}' is not configured or disabled")
        desc = PROVIDER_CATALOG[cfg.provider_type]
        base = (cfg.endpoint_url or desc.default_endpoint).rstrip("/")
        validate_endpoint_url(base, allow_http_local=desc.is_local or cfg.routing_policy.allow_private_lan)
        secret = self._registry.get_secret_internal(cfg.id)
        if desc.requires_api_key and not secret:
            raise RuntimeError(f"STT provider '{cfg.display_name}' is missing API credentials")

        eff_model = (model or "whisper-1").strip()
        ext = "webm" if "webm" in mime_type else ("wav" if "wav" in mime_type else "ogg")
        headers: dict[str, str] = {}
        if secret:
            headers["Authorization"] = f"Bearer {secret}"
        data: dict[str, str] = {"model": eff_model}
        if language_hint and language_hint.lower() not in ("auto", "hinglish", "hi-en"):
            # Whisper accepts ISO-639-1 (`en` or `hi`); omit for mixed Hindi-English auto code-switching
            data["language"] = language_hint.split("-")[0].lower()
        combined_prompt = ", ".join(p for p in (DEFAULT_TECH_VOCABULARY_HINTS, prompt_hints or "") if p.strip())
        if combined_prompt:
            data["prompt"] = combined_prompt[:800]

        files = {"file": (f"speech.{ext}", audio_bytes, mime_type or "audio/webm")}
        url = f"{base}/audio/transcriptions"
        if self._http is not None:
            resp = await self._http.post(url, headers=headers, data=data, files=files, timeout=45.0)
        else:
            async with httpx.AsyncClient(trust_env=False, timeout=45.0) as client:
                resp = await client.post(url, headers=headers, data=data, files=files)
        if resp.status_code >= 400:
            raise RuntimeError(f"STT HTTP {resp.status_code}: {redact_secrets(resp.text[:240])}")
        body = resp.json()
        txt = str(body.get("text") or "").strip()
        return SttResult(
            text=txt,
            language=body.get("language") or language_hint,
            provider_id=cfg.id,
            model=eff_model,
            duration_s=body.get("duration") if isinstance(body.get("duration"), (int, float)) else None,
        )


class OpenAiCompatTtsProvider:
    """Chained Text-to-Speech via explicitly configured OpenAI/compat `/audio/speech` endpoint."""

    def __init__(
        self,
        *,
        provider_registry: Any,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self._registry = provider_registry
        self._http = http_client

    async def synthesize(
        self,
        *,
        text: str,
        provider_id: str,
        model: str | None,
        voice: str | None,
        response_format: str = "mp3",
    ) -> TtsResult:
        cfg = self._registry.get_provider(provider_id)
        if cfg is None or not cfg.enabled:
            raise RuntimeError(f"TTS provider '{provider_id}' is not configured or disabled")
        desc = PROVIDER_CATALOG[cfg.provider_type]
        base = (cfg.endpoint_url or desc.default_endpoint).rstrip("/")
        validate_endpoint_url(base, allow_http_local=desc.is_local or cfg.routing_policy.allow_private_lan)
        secret = self._registry.get_secret_internal(cfg.id)
        if desc.requires_api_key and not secret:
            raise RuntimeError(f"TTS provider '{cfg.display_name}' is missing API credentials")

        eff_model = (model or "tts-1").strip()
        eff_voice = (voice or "alloy").strip()
        headers = {"Content-Type": "application/json"}
        if secret:
            headers["Authorization"] = f"Bearer {secret}"
        payload = {
            "model": eff_model,
            "input": text[:4096],
            "voice": eff_voice,
            "response_format": response_format,
        }
        url = f"{base}/audio/speech"
        if self._http is not None:
            resp = await self._http.post(url, headers=headers, json=payload, timeout=45.0)
        else:
            async with httpx.AsyncClient(trust_env=False, timeout=45.0) as client:
                resp = await client.post(url, headers=headers, json=payload)
        if resp.status_code >= 400:
            raise RuntimeError(f"TTS HTTP {resp.status_code}: {redact_secrets(resp.text[:240])}")

        b64 = base64.b64encode(resp.content).decode("ascii")
        mime = "audio/wav" if response_format == "wav" else "audio/mpeg"
        return TtsResult(
            audio_base64=b64,
            mime_type=mime,
            provider_id=cfg.id,
            model=eff_model,
            voice=eff_voice,
            fallback_browser_tts=False,
            char_count=len(text[:4096]),
        )


@dataclass
class VoiceTurnSession:
    turn_id: str
    state: str = "idle"
    cancelled: bool = False
    started_at: str = field(default_factory=utc_now_iso)


class VoiceInteractionService:
    """Provider-neutral CEO Voice Interaction orchestrator (chained first, optional realtime)."""

    def __init__(
        self,
        *,
        supervisor: SupervisorClientProtocol,
        ceo_orchestrator: Any,
        stt_provider: SpeechToTextProvider | None = None,
        tts_provider: TextToSpeechProvider | None = None,
    ) -> None:
        self._sup = supervisor
        self._ceo = ceo_orchestrator
        self._stt = stt_provider
        self._tts = tts_provider
        self._active_turns: dict[str, VoiceTurnSession] = {}

    async def _emit_voice_event(
        self, *, event_type: str, turn_id: str, payload: dict[str, Any]
    ) -> None:
        try:
            await self._sup.db_append_event(
                {
                    "eventId": f"evt-voice-{uuid.uuid4().hex[:12]}",
                    "schemaVersion": 1,
                    "correlationId": turn_id,
                    "agentId": "agent-ceo-root",
                    "runId": None,
                    "sessionId": None,
                    "taskId": None,
                    "eventType": event_type,
                    "source": "voice_service",
                    "occurredAt": utc_now_iso(),
                    "payloadJson": json.dumps(payload, ensure_ascii=False),
                    "redacted": False,
                }
            )
        except Exception:
            pass

    def cancel_turn(self, turn_id: str) -> bool:
        t = self._active_turns.get(turn_id)
        if t is None:
            return False
        t.cancelled = True
        t.state = "interrupted"
        return True

    async def handle_voice_turn(
        self,
        *,
        workspace_root: str = ".",
        transcript_text: str | None = None,
        audio_base64: str | None = None,
        audio_mime_type: str = "audio/webm",
        language_hint: str | None = None,  # en | hi | hi-en | auto
        prompt_hints: str | None = None,
        stt_provider_id: str | None = None,
        stt_model: str | None = None,
        ceo_provider_id: str | None = None,
        ceo_model: str | None = None,
        tts_provider_id: str | None = None,
        tts_model: str | None = None,
        tts_voice: str | None = None,
        persist_transcript: bool = False,
        allow_delegation: bool | None = None,
        turn_id: str | None = None,
    ) -> dict[str, Any]:
        """Execute voice turn without storing raw audio & keeping normal CEO approval rules."""
        tid = turn_id or f"vturn-{uuid.uuid4().hex[:10]}"
        session = VoiceTurnSession(turn_id=tid, state="listening")
        self._active_turns[tid] = session

        # Privacy guarantee: raw audio stays in ephemeral local variable only, never persisted or logged.
        await self._emit_voice_event(
            event_type="voice.session.started",
            turn_id=tid,
            payload={
                "hasAudioInput": bool(audio_base64),
                "languageHint": language_hint or "auto",
                "persistTranscript": bool(persist_transcript),
                "rawAudioPersisted": False,
            },
        )

        stt_res: SttResult | None = None
        try:
            clean_transcript = (transcript_text or "").strip()
            if not clean_transcript:
                if not audio_base64:
                    session.state = "error"
                    raise ValueError("Either transcriptText or audioBase64 must be provided")
                session.state = "transcribing"
                raw_bytes = base64.b64decode(audio_base64, validate=False)
                if len(raw_bytes) > 16 * 1024 * 1024:
                    raise ValueError("Voice audio payload exceeds 16 MiB bound")
                if self._stt is None or not stt_provider_id:
                    raise RuntimeError(
                        "No remote Speech-to-Text provider configured; supply browser transcript or configure STT provider"
                    )
                stt_res = await self._stt.transcribe(
                    audio_bytes=raw_bytes,
                    mime_type=audio_mime_type,
                    provider_id=stt_provider_id,
                    model=stt_model,
                    language_hint=language_hint,
                    prompt_hints=prompt_hints,
                )
                del raw_bytes
                clean_transcript = stt_res.text.strip()
                if not clean_transcript:
                    raise RuntimeError("Speech-to-Text returned empty transcript")
            else:
                stt_res = SttResult(
                    text=clean_transcript,
                    language=language_hint,
                    provider_id=stt_provider_id or "client_transcript",
                    model=stt_model,
                )

            if stt_res and stt_res.provider_id not in ("client_transcript", "browser_webspeech"):
                try:
                    await self._sup.db_record_usage(
                        {
                            "sourceKind": "voice_stt",
                            "providerId": stt_res.provider_id,
                            "model": stt_res.model,
                            "agentId": "agent-ceo-root",
                            "costUsd": stt_res.cost_usd,
                            "billingSource": "provider_reported" if stt_res.cost_usd is not None else "unknown",
                            "estimated": bool(stt_res.estimated),
                            "metadataJson": json.dumps({"durationSec": stt_res.duration_s}),
                        }
                    )
                except Exception:
                    pass

            await self._emit_voice_event(
                event_type="voice.session.transcribed",
                turn_id=tid,
                payload={
                    "providerId": stt_res.provider_id if stt_res else "unknown",
                    "charCount": len(clean_transcript),
                    "transcriptPreview": redact_secrets(clean_transcript[:200]) if persist_transcript else "[redacted_by_retention_policy]",
                },
            )

            if session.cancelled:
                await self._emit_voice_event(
                    event_type="voice.session.interrupted",
                    turn_id=tid,
                    payload={"stage": "after_stt"},
                )
                return {
                    "turnId": tid,
                    "state": "interrupted",
                    "transcript": clean_transcript,
                    "reply": "",
                    "rawAudioPersisted": False,
                }

            session.state = "thinking"
            ceo_out = await self._ceo.handle_turn(
                message=clean_transcript,
                workspace_root=workspace_root,
                provider_id=ceo_provider_id,
                model=ceo_model,
                allow_delegation=allow_delegation,
                source_channel="voice",
            )
            if ceo_out.get("delegated"):
                session.state = "delegating"

            if session.cancelled:
                await self._emit_voice_event(
                    event_type="voice.session.interrupted",
                    turn_id=tid,
                    payload={"stage": "after_ceo"},
                )
                return {
                    "turnId": tid,
                    "state": "interrupted",
                    "transcript": clean_transcript,
                    "reply": ceo_out.get("reply", ""),
                    "ceo": ceo_out,
                    "rawAudioPersisted": False,
                }

            session.state = "speaking"
            reply_text = str(ceo_out.get("reply") or "").strip()
            tts_res: TtsResult
            if self._tts is not None and tts_provider_id and reply_text:
                try:
                    tts_res = await self._tts.synthesize(
                        text=reply_text,
                        provider_id=tts_provider_id,
                        model=tts_model,
                        voice=tts_voice,
                    )
                    try:
                        await self._sup.db_record_usage(
                            {
                                "sourceKind": "voice_tts",
                                "providerId": tts_res.provider_id,
                                "model": tts_res.model,
                                "agentId": "agent-ceo-root",
                                "costUsd": tts_res.cost_usd,
                                "billingSource": "provider_reported" if tts_res.cost_usd is not None else "unknown",
                                "metadataJson": json.dumps({"charCount": tts_res.char_count, "voice": tts_res.voice}),
                            }
                        )
                    except Exception:
                        pass
                except Exception as exc:
                    tts_res = TtsResult(
                        audio_base64=None,
                        mime_type=None,
                        provider_id="browser_speech_synthesis",
                        fallback_browser_tts=True,
                        char_count=len(reply_text),
                        error=redact_secrets(str(exc)),
                    )
            else:
                tts_res = TtsResult(
                    audio_base64=None,
                    mime_type=None,
                    provider_id="browser_speech_synthesis",
                    fallback_browser_tts=True,
                    char_count=len(reply_text),
                )

            session.state = "idle"
            await self._emit_voice_event(
                event_type="voice.session.completed",
                turn_id=tid,
                payload={
                    "delegated": bool(ceo_out.get("delegated")),
                    "approvalRequired": bool(ceo_out.get("approvalRequired")),
                    "ttsProvider": tts_res.provider_id,
                    "ttsFallbackBrowser": tts_res.fallback_browser_tts,
                },
            )
            return {
                "turnId": tid,
                "state": "speaking" if (tts_res.audio_base64 or tts_res.fallback_browser_tts) else "idle",
                "transcript": clean_transcript,
                "language": stt_res.language if stt_res else language_hint,
                "reply": reply_text,
                "ceo": ceo_out,
                "stt": {
                    "providerId": stt_res.provider_id if stt_res else None,
                    "model": stt_res.model if stt_res else None,
                    "durationSec": stt_res.duration_s if stt_res else None,
                },
                "tts": {
                    "providerId": tts_res.provider_id,
                    "model": tts_res.model,
                    "voice": tts_res.voice,
                    "audioBase64": tts_res.audio_base64,
                    "mimeType": tts_res.mime_type,
                    "fallbackBrowserTts": tts_res.fallback_browser_tts,
                    "error": tts_res.error,
                },
                "rawAudioPersisted": False,
                "transcriptPersisted": bool(persist_transcript),
            }

        except asyncio.CancelledError:
            session.state = "interrupted"
            await self._emit_voice_event(
                event_type="voice.session.interrupted",
                turn_id=tid,
                payload={"stage": "cancelled"},
            )
            raise
        except Exception as exc:
            session.state = "error"
            err_msg = redact_secrets(str(exc))
            await self._emit_voice_event(
                event_type="voice.session.failed",
                turn_id=tid,
                payload={"error": err_msg[:300]},
            )
            raise
        finally:
            self._active_turns.pop(tid, None)
