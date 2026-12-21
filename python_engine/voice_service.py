"""Phase 7+10 CEO Voice Interaction Service (separated STT, TTS Vault BYO, local model bridge)."""

from __future__ import annotations

import base64
import binascii
from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
from typing import Any, Protocol
import uuid

import httpx

from gateway_types import redact_secrets
from voice_models import decode_and_normalize_wav_to_16k_mono

MAX_AUDIO_BASE64_BYTES = 16 * 1024 * 1024

ELEVENLABS_FREE_LIMIT_NOTE = (
    "ElevenLabs Free API plan includes limited monthly characters and does NOT permit API access to community "
    "Voice Library voices; only default/account voices permitted on your current plan are returned."
)

FISH_AUDIO_TIER_NOTE = (
    "Fish Audio Creator plan free credits and the Developer API are separate products. "
    "`s3-pro-free` is free to call with no latency or uptime SLA; `s3-pro` requires Developer API billing."
)


class VoiceValidationError(ValueError):
    """Structured voice validation error carrying a safe user-facing recovery hint."""

    def __init__(self, message: str, *, recovery_hint: str = "") -> None:
        super().__init__(message)
        self.recovery_hint = recovery_hint


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


@dataclass
class SttResult:
    text: str
    language: str | None = None
    provider_id: str | None = None
    model: str | None = None
    duration_s: float | None = None
    cost_usd: float | None = None


@dataclass
class TtsResult:
    audio_base64: str | None = None
    mime_type: str | None = None
    provider_id: str | None = None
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
        model: str | None = None,
        language_hint: str | None = None,
        prompt_hints: str | None = None,
    ) -> SttResult: ...


class TextToSpeechProvider(Protocol):
    async def synthesize(
        self,
        *,
        text: str,
        provider_id: str,
        model: str | None = None,
        voice: str | None = None,
    ) -> TtsResult: ...


class RealtimeVoiceProvider(Protocol):
    async def create_ephemeral_session(
        self, *, provider_id: str, model: str | None = None
    ) -> dict[str, Any]: ...


class OpenAiCompatSttProvider:
    """OpenAI-compatible `/audio/transcriptions` adapter using provider_registry secrets."""

    def __init__(
        self,
        *,
        provider_registry: Any,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._registry = provider_registry
        self._transport = transport

    async def transcribe(
        self,
        *,
        audio_bytes: bytes,
        mime_type: str,
        provider_id: str,
        model: str | None = None,
        language_hint: str | None = None,
        prompt_hints: str | None = None,
    ) -> SttResult:
        cfg = self._registry.get_provider(provider_id)
        if not cfg or not cfg.enabled:
            raise RuntimeError(f"STT provider '{provider_id}' is not enabled or configured")
        secret = self._registry.get_secret(provider_id)
        headers: dict[str, str] = {}
        if secret:
            headers["Authorization"] = f"Bearer {secret}"
        base = (cfg.base_url or "https://api.openai.com/v1").rstrip("/")
        url = f"{base}/audio/transcriptions"
        eff_model = model or "gpt-4o-mini-transcribe"
        ext = "wav" if "wav" in mime_type else ("ogg" if "ogg" in mime_type else "webm")
        data: dict[str, str] = {"model": eff_model}
        if language_hint and language_hint not in ("hi-en", "auto"):
            data["language"] = language_hint
        if prompt_hints:
            data["prompt"] = prompt_hints

        async with httpx.AsyncClient(timeout=httpx.Timeout(45.0), transport=self._transport) as client:
            resp = await client.post(
                url,
                headers=headers,
                data=data,
                files={"file": (f"voice.{ext}", audio_bytes, mime_type or "audio/webm")},
            )
            if resp.status_code == 429:
                raise RuntimeError("Cloud STT provider quota/rate limit reached (HTTP 429).")
            if resp.status_code in (401, 403):
                raise RuntimeError("Cloud STT authentication failed (check API key in Settings).")
            if resp.status_code >= 400:
                raise RuntimeError(f"STT provider returned HTTP {resp.status_code}: {resp.text[:240]}")
            parsed = resp.json()
            text = str(parsed.get("text") or "").strip()
            return SttResult(
                text=text,
                language=parsed.get("language") or language_hint,
                provider_id=provider_id,
                model=eff_model,
                duration_s=parsed.get("duration"),
            )


class OpenAiCompatTtsProvider:
    """OpenAI-compatible `/audio/speech` adapter bounded in memory; never logs secrets."""

    def __init__(
        self,
        *,
        provider_registry: Any,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._registry = provider_registry
        self._transport = transport

    async def synthesize(
        self,
        *,
        text: str,
        provider_id: str,
        model: str | None = None,
        voice: str | None = None,
    ) -> TtsResult:
        cfg = self._registry.get_provider(provider_id)
        if not cfg or not cfg.enabled:
            raise RuntimeError(f"TTS provider '{provider_id}' is not enabled or configured")
        secret = self._registry.get_secret(provider_id)
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if secret:
            headers["Authorization"] = f"Bearer {secret}"
        base = (cfg.base_url or "https://api.openai.com/v1").rstrip("/")
        url = f"{base}/audio/speech"
        eff_model = model or "tts-1"
        eff_voice = voice or "alloy"
        trimmed = text.strip()[:4000]
        async with httpx.AsyncClient(timeout=httpx.Timeout(45.0), transport=self._transport) as client:
            resp = await client.post(
                url,
                headers=headers,
                json={"model": eff_model, "input": trimmed, "voice": eff_voice, "response_format": "mp3"},
            )
            if resp.status_code == 429:
                raise RuntimeError("OpenAI TTS rate/quota limit reached (HTTP 429).")
            if resp.status_code >= 400:
                raise RuntimeError(f"TTS provider returned HTTP {resp.status_code}: {resp.text[:240]}")
            audio_b64 = base64.b64encode(resp.content).decode("ascii")
            return TtsResult(
                audio_base64=audio_b64,
                mime_type="audio/mpeg",
                provider_id=provider_id,
                model=eff_model,
                voice=eff_voice,
                fallback_browser_tts=False,
                char_count=len(trimmed),
            )


class FishAudioTtsProvider:
    """User BYO Vault credential adapter for Fish Audio Developer API (`/v1/tts` & `/model`)."""

    def __init__(self, *, supervisor: Any, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._sup = supervisor
        self._transport = transport

    async def _require_api_key(self) -> str:
        res = await self._sup.get_tts_secret("fish_audio")
        secret = str(res.get("secret") or "").strip() if res.get("hasSecret") else ""
        if not secret:
            raise RuntimeError("Fish Audio API key not saved in OS Credential Vault.")
        return secret

    async def list_voices(self) -> dict[str, Any]:
        key = await self._require_api_key()
        async with httpx.AsyncClient(timeout=httpx.Timeout(20.0), transport=self._transport) as client:
            resp = await client.get(
                "https://api.fish.audio/model",
                params={"page_size": 25, "page_number": 1, "sort_by": "score"},
                headers={"Authorization": f"Bearer {key}"},
            )
            if resp.status_code in (401, 403):
                raise RuntimeError("Fish Audio API key rejected (HTTP 401/403).")
            if resp.status_code == 402:
                raise RuntimeError("Fish Audio Developer API requires credit/balance for this endpoint (HTTP 402).")
            if resp.status_code >= 400:
                raise RuntimeError(f"Fish Audio returned HTTP {resp.status_code}: {resp.text[:200]}")
            data = resp.json()
        items = data.get("items") or data.get("data") or []
        voices = [
            {
                "id": str(v.get("_id") or v.get("id") or ""),
                "name": str(v.get("title") or v.get("name") or "Voice"),
                "languages": v.get("languages") or [],
                "category": "fish_audio_catalog",
                "previewText": "Testing AtelierOS voice via Fish Audio.",
            }
            for v in items
            if v.get("_id") or v.get("id")
        ]
        return {
            "provider": "fish_audio",
            "models": ["s3-pro-free", "s3-pro"],
            "voices": voices,
            "tierNote": FISH_AUDIO_TIER_NOTE,
        }

    async def synthesize(
        self,
        *,
        text: str,
        provider_id: str = "fish_audio",
        model: str | None = None,
        voice: str | None = None,
    ) -> TtsResult:
        key = await self._require_api_key()
        eff_model = model if model in ("s3-pro", "s3-pro-free") else "s3-pro-free"
        trimmed = text.strip()[:3500]
        payload: dict[str, Any] = {"text": trimmed, "format": "mp3"}
        if voice and voice.strip():
            payload["reference_id"] = voice.strip()
        async with httpx.AsyncClient(timeout=httpx.Timeout(45.0), transport=self._transport) as client:
            resp = await client.post(
                "https://api.fish.audio/v1/tts",
                headers={
                    "Authorization": f"Bearer {key}",
                    "Content-Type": "application/json",
                    "model": eff_model,
                },
                json=payload,
            )
            if resp.status_code == 429:
                raise RuntimeError("Fish Audio API quota/rate limit reached (HTTP 429).")
            if resp.status_code in (401, 403):
                raise RuntimeError("Fish Audio API authentication failed (check API key in Vault).")
            if resp.status_code >= 400:
                raise RuntimeError(f"Fish Audio TTS returned HTTP {resp.status_code}: {resp.text[:200]}")
            audio_b64 = base64.b64encode(resp.content).decode("ascii")
            return TtsResult(
                audio_base64=audio_b64,
                mime_type="audio/mpeg",
                provider_id="fish_audio",
                model=eff_model,
                voice=voice or "default",
                fallback_browser_tts=False,
                char_count=len(trimmed),
            )


class ElevenLabsTtsProvider:
    """User BYO Vault credential adapter for ElevenLabs API (`/v1/voices`, `/v1/text-to-speech/{voice_id}`)."""

    def __init__(self, *, supervisor: Any, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._sup = supervisor
        self._transport = transport

    async def _require_api_key(self) -> str:
        res = await self._sup.get_tts_secret("elevenlabs")
        secret = str(res.get("secret") or "").strip() if res.get("hasSecret") else ""
        if not secret:
            raise RuntimeError("ElevenLabs API key not saved in OS Credential Vault.")
        return secret

    async def list_voices(self) -> dict[str, Any]:
        key = await self._require_api_key()
        async with httpx.AsyncClient(timeout=httpx.Timeout(20.0), transport=self._transport) as client:
            v_resp = await client.get(
                "https://api.elevenlabs.io/v1/voices",
                headers={"xi-api-key": key},
            )
            if v_resp.status_code in (401, 403):
                raise RuntimeError("ElevenLabs API key rejected (HTTP 401/403).")
            if v_resp.status_code >= 400:
                raise RuntimeError(f"ElevenLabs returned HTTP {v_resp.status_code}: {v_resp.text[:200]}")
            voices_json = v_resp.json()

            sub_tier = "unknown"
            remaining_chars: int | None = None
            try:
                s_resp = await client.get(
                    "https://api.elevenlabs.io/v1/user/subscription",
                    headers={"xi-api-key": key},
                )
                if s_resp.status_code == 200:
                    s_data = s_resp.json()
                    sub_tier = str(s_data.get("tier") or "free")
                    limit_c = s_data.get("character_limit")
                    used_c = s_data.get("character_count")
                    if isinstance(limit_c, int) and isinstance(used_c, int):
                        remaining_chars = max(0, limit_c - used_c)
            except Exception:
                pass

        raw_voices = voices_json.get("voices") or []
        voices = []
        for v in raw_voices:
            cat = str(v.get("category") or "premade")
            # Free API tier cannot access third-party Voice Library voices via API; label honestly.
            restricted_on_free = sub_tier.lower() == "free" and cat.lower() in ("professional", "generated", "high_quality", "voice_library")
            voices.append(
                {
                    "id": str(v.get("voice_id") or ""),
                    "name": str(v.get("name") or "Voice"),
                    "category": cat,
                    "restrictedOnFreeApi": restricted_on_free,
                    "previewUrl": v.get("preview_url"),
                }
            )
        return {
            "provider": "elevenlabs",
            "tier": sub_tier,
            "remainingCharacters": remaining_chars,
            "models": ["eleven_flash_v2_5", "eleven_multilingual_v2", "eleven_turbo_v2_5"],
            "voices": [v for v in voices if v["id"]],
            "tierNote": ELEVENLABS_FREE_LIMIT_NOTE,
        }

    async def synthesize(
        self,
        *,
        text: str,
        provider_id: str = "elevenlabs",
        model: str | None = None,
        voice: str | None = None,
    ) -> TtsResult:
        key = await self._require_api_key()
        eff_voice = (voice or "JBFqnCBsd6RMkjVDRZzb").strip()
        eff_model = (model or "eleven_flash_v2_5").strip()
        trimmed = text.strip()[:3500]
        async with httpx.AsyncClient(timeout=httpx.Timeout(45.0), transport=self._transport) as client:
            resp = await client.post(
                f"https://api.elevenlabs.io/v1/text-to-speech/{eff_voice}",
                headers={
                    "xi-api-key": key,
                    "Content-Type": "application/json",
                    "Accept": "audio/mpeg",
                },
                json={"text": trimmed, "model_id": eff_model},
            )
            if resp.status_code == 429:
                raise RuntimeError("ElevenLabs API quota/rate limit reached (HTTP 429).")
            if resp.status_code == 402:
                raise RuntimeError(
                    "Selected voice requires a paid ElevenLabs API tier (Voice Library voices are excluded from Free API access)."
                )
            if resp.status_code in (401, 403):
                raise RuntimeError("ElevenLabs API authentication failed (check API key in Vault).")
            if resp.status_code >= 400:
                raise RuntimeError(f"ElevenLabs TTS returned HTTP {resp.status_code}: {resp.text[:200]}")
            audio_b64 = base64.b64encode(resp.content).decode("ascii")
            return TtsResult(
                audio_base64=audio_b64,
                mime_type="audio/mpeg",
                provider_id="elevenlabs",
                model=eff_model,
                voice=eff_voice,
                fallback_browser_tts=False,
                char_count=len(trimmed),
            )


def validate_and_prepare_audio(audio_base64: str, audio_mime_type: str) -> tuple[bytes, str]:
    """Decode & validate base64 audio bytes; normalizes WAV PCM cleanly and rejects malformed payloads."""
    cleaned_b64 = "".join(audio_base64.split())
    if not cleaned_b64:
        raise VoiceValidationError(
            "Empty audio payload supplied.",
            recovery_hint="Hold Speak while talking, check microphone access, or type your message.",
        )
    if len(cleaned_b64) > MAX_AUDIO_BASE64_BYTES:
        raise VoiceValidationError(
            "Voice audio payload exceeds 16 MiB bound.",
            recovery_hint="Keep voice turns shorter or switch to text input.",
        )
    try:
        raw_bytes = base64.b64decode(cleaned_b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise VoiceValidationError(
            f"Invalid base64 audio encoding: {exc}",
            recovery_hint="Recorder produced malformed audio data; retry or type your message.",
        ) from exc

    if len(raw_bytes) < 24:
        raise VoiceValidationError(
            "Audio recording was too short or empty.",
            recovery_hint="Hold Speak slightly longer (at least ~0.3s) or type your message below.",
        )

    mime_low = (audio_mime_type or "audio/webm").lower()
    if "wav" in mime_low or raw_bytes[:4] == b"RIFF":
        try:
            norm_wav, duration_s, _ = decode_and_normalize_wav_to_16k_mono(raw_bytes)
        except ValueError as exc:
            raise VoiceValidationError(
                str(exc),
                recovery_hint="Switch microphone format or input device in Voice Setup.",
            ) from exc
        if duration_s < 0.12 or not norm_wav:
            raise VoiceValidationError(
                "Recorded audio clip was too brief to transcribe.",
                recovery_hint="Speak clearly for at least ~0.3 seconds or type your message.",
            )
        return norm_wav, "audio/wav"

    return raw_bytes, audio_mime_type


@dataclass
class VoiceTurnSession:
    turn_id: str
    state: str = "idle"
    cancelled: bool = False
    started_at: str = field(default_factory=utc_now_iso)


class VoiceInteractionService:
    """Separated STT/TTS voice pipeline backed by CeoOrchestrator without weakening approval or secret safety."""

    def __init__(
        self,
        *,
        supervisor: Any,
        ceo_orchestrator: Any,
        stt_provider: SpeechToTextProvider | None = None,
        tts_provider: TextToSpeechProvider | None = None,
        model_manager: Any | None = None,
        http_transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._sup = supervisor
        self._ceo = ceo_orchestrator
        self._stt = stt_provider
        self._tts = tts_provider
        self._models = model_manager
        self._fish = FishAudioTtsProvider(supervisor=supervisor, transport=http_transport)
        self._elevenlabs = ElevenLabsTtsProvider(supervisor=supervisor, transport=http_transport)
        self._turns: dict[str, VoiceTurnSession] = {}

    async def _emit_voice_event(self, *, event_type: str, turn_id: str, payload: dict[str, Any]) -> None:
        try:
            await self._sup.db_append_event(
                {
                    "id": f"ev-voice-{uuid.uuid4().hex[:12]}",
                    "eventType": event_type,
                    "source": "ceo.voice",
                    "agentId": "agent-ceo-root",
                    "correlationId": turn_id,
                    "payloadJson": json.dumps(payload),
                    "occurredAt": utc_now_iso(),
                }
            )
        except Exception:
            pass

    def cancel_turn(self, turn_id: str) -> bool:
        t = self._turns.get(turn_id)
        if not t:
            return False
        t.cancelled = True
        t.state = "interrupted"
        return True

    async def list_tts_account_voices(self, provider: str) -> dict[str, Any]:
        p = provider.strip().lower()
        if p == "fish_audio":
            return await self._fish.list_voices()
        if p == "elevenlabs":
            return await self._elevenlabs.list_voices()
        if p in ("disabled", "text_only"):
            return {"provider": "disabled", "voices": [], "models": [], "tierNote": "TTS disabled."}
        if p == "local_tts":
            return {
                "provider": "local_tts",
                "voices": [],
                "models": ["mithi-tiny"],
                "tierNote": "Local speech model weights are downloaded optionally via Model Manager.",
            }
        raise ValueError(f"Unsupported TTS account provider '{provider}'")

    async def _synthesize_for_mode(
        self,
        *,
        text: str,
        tts_mode: str | None,
        tts_provider_id: str | None,
        tts_model: str | None,
        tts_voice: str | None,
    ) -> TtsResult:
        mode = (tts_mode or "").strip().lower()
        trimmed = text.strip()[:4000]
        if mode in ("disabled", "none", "text_only") or not trimmed:
            return TtsResult(
                audio_base64=None,
                mime_type=None,
                provider_id="disabled",
                fallback_browser_tts=False,
                char_count=len(trimmed),
            )
        if mode == "fish_audio":
            return await self._fish.synthesize(text=trimmed, model=tts_model, voice=tts_voice)
        if mode == "elevenlabs":
            return await self._elevenlabs.synthesize(text=trimmed, model=tts_model, voice=tts_voice)
        if mode == "browser_speech" or (not mode and not tts_provider_id):
            return TtsResult(
                audio_base64=None,
                mime_type=None,
                provider_id="browser_speech_synthesis",
                fallback_browser_tts=True,
                char_count=len(trimmed),
            )
        if self._tts is not None and tts_provider_id:
            return await self._tts.synthesize(
                text=trimmed,
                provider_id=tts_provider_id,
                model=tts_model,
                voice=tts_voice,
            )
        return TtsResult(
            audio_base64=None,
            mime_type=None,
            provider_id="browser_speech_synthesis",
            fallback_browser_tts=True,
            char_count=len(trimmed),
        )

    async def synthesize_preview(
        self,
        *,
        tts_mode: str,
        text: str = "AtelierOS voice check complete.",
        tts_provider_id: str | None = None,
        tts_model: str | None = None,
        tts_voice: str | None = None,
    ) -> dict[str, Any]:
        clean_text = text.strip() or "AtelierOS voice check complete."
        res = await self._synthesize_for_mode(
            text=clean_text,
            tts_mode=tts_mode,
            tts_provider_id=tts_provider_id,
            tts_model=tts_model,
            tts_voice=tts_voice,
        )
        return {
            "providerId": res.provider_id,
            "model": res.model,
            "voice": res.voice,
            "mimeType": res.mime_type,
            "audioBase64": res.audio_base64,
            "fallbackBrowserTts": res.fallback_browser_tts,
            "charCount": res.char_count,
            "error": res.error,
        }

    async def handle_voice_turn(
        self,
        *,
        workspace_root: str = ".",
        transcript_text: str | None = None,
        audio_base64: str | None = None,
        audio_mime_type: str = "audio/webm",
        language_hint: str | None = None,  # "en" | "hi" | "hi-en" | "auto"
        prompt_hints: str | None = None,
        stt_mode: str | None = None,  # "local_whisper" | "cloud_openai" | "browser_speech" | "text_only"
        stt_provider_id: str | None = None,
        stt_model: str | None = None,
        ceo_provider_id: str | None = None,
        ceo_model: str | None = None,
        tts_mode: str | None = None,  # "disabled" | "fish_audio" | "elevenlabs" | "local_tts" | "browser_speech" | "cloud_openai"
        tts_provider_id: str | None = None,
        tts_model: str | None = None,
        tts_voice: str | None = None,
        persist_transcript: bool = False,
        allow_delegation: bool | None = None,
        transcribe_only: bool = False,
        turn_id: str | None = None,
    ) -> dict[str, Any]:
        tid = turn_id or f"vturn_{uuid.uuid4().hex[:10]}"
        session = VoiceTurnSession(turn_id=tid, state="listening")
        self._turns[tid] = session

        await self._emit_voice_event(
            event_type="voice.session.started",
            turn_id=tid,
            payload={
                "languageHint": language_hint or "auto",
                "sttMode": stt_mode or "auto",
                "ttsMode": tts_mode or ("cloud_openai" if tts_provider_id else "browser_speech"),
                "persistTranscript": persist_transcript,
                "rawAudioPersisted": False,
            },
        )

        stt_res: SttResult | None = None
        try:
            clean_transcript = (transcript_text or "").strip()
            if not clean_transcript:
                if not audio_base64 or not str(audio_base64).strip():
                    session.state = "error"
                    raise VoiceValidationError(
                        "Either transcriptText or audioBase64 must be provided.",
                        recovery_hint="Speak clearly after clicking Speak, or type your message into the Voice box.",
                    )
                session.state = "transcribing"
                raw_bytes, norm_mime = validate_and_prepare_audio(audio_base64, audio_mime_type)

                use_local_stt = (stt_mode or "").strip().lower() == "local_whisper" or (
                    not stt_provider_id and self._models is not None
                )
                if use_local_stt and self._models is not None:
                    local_out = self._models.transcribe_local(
                        audio_bytes=raw_bytes,
                        mime_type=norm_mime,
                        model_id=stt_model,
                        language_hint=language_hint,
                        prompt_hints=prompt_hints,
                    )
                    stt_res = SttResult(
                        text=str(local_out.get("text") or ""),
                        language=local_out.get("language") or language_hint,
                        provider_id="local_whisper",
                        model=local_out.get("model"),
                        duration_s=local_out.get("durationS"),
                        cost_usd=0.0,
                    )
                elif self._stt is not None and stt_provider_id:
                    stt_res = await self._stt.transcribe(
                        audio_bytes=raw_bytes,
                        mime_type=norm_mime,
                        provider_id=stt_provider_id,
                        model=stt_model,
                        language_hint=language_hint,
                        prompt_hints=prompt_hints,
                    )
                else:
                    raise RuntimeError(
                        "No Speech-to-Text engine is configured or downloaded. Download optional local Whisper in Voice Setup, configure OpenAI STT, or use text input."
                    )

                clean_transcript = stt_res.text.strip()
                if not clean_transcript:
                    raise VoiceValidationError(
                        "No speech words were recognized from the audio clip.",
                        recovery_hint="Check your microphone input level or type/edit your command directly.",
                    )
                try:
                    await self._sup.db_record_usage(
                        {
                            "sourceKind": "voice_stt",
                            "providerId": stt_res.provider_id,
                            "model": stt_res.model,
                            "agentId": "agent-ceo-root",
                            "costUsd": stt_res.cost_usd,
                            "billingSource": "local_free" if stt_res.provider_id == "local_whisper" else ("provider_reported" if stt_res.cost_usd is not None else "unknown"),
                            "metadataJson": json.dumps({"durationS": stt_res.duration_s, "language": stt_res.language}),
                        }
                    )
                except Exception:
                    pass

            if session.cancelled:
                return {"turnId": tid, "state": "interrupted", "cancelled": True, "rawAudioPersisted": False}

            session.state = "thinking"
            await self._emit_voice_event(
                event_type="voice.transcript.final",
                turn_id=tid,
                payload={
                    "language": (stt_res.language if stt_res else language_hint) or "auto",
                    "transcript": clean_transcript if persist_transcript else "[redacted_by_retention_policy]",
                    "transcriptPersisted": persist_transcript,
                    "rawAudioPersisted": False,
                },
            )

            stt_meta = (
                {
                    "providerId": stt_res.provider_id,
                    "model": stt_res.model,
                    "durationSec": stt_res.duration_s,
                }
                if stt_res is not None
                else None
            )

            if transcribe_only and stt_res is not None:
                session.state = "idle"
                return {
                    "turnId": tid,
                    "state": "idle",
                    "awaitingConfirmation": True,
                    "transcript": clean_transcript,
                    "language": (stt_res.language if stt_res else language_hint) or "auto",
                    "reply": "",
                    "ceo": None,
                    "stt": stt_meta,
                    "tts": {
                        "audioBase64": None,
                        "mimeType": None,
                        "providerId": "disabled",
                        "model": None,
                        "voice": None,
                        "fallbackBrowserTts": False,
                        "charCount": 0,
                        "error": None,
                    },
                    "rawAudioPersisted": False,
                    "transcriptPersisted": persist_transcript,
                }

            ceo_out = await self._ceo.handle_turn(
                message=clean_transcript,
                workspace_root=workspace_root,
                provider_id=ceo_provider_id,
                model=ceo_model,
                allow_delegation=allow_delegation,
                source_channel="voice",
            )

            if session.cancelled:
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
            if reply_text:
                try:
                    tts_res = await self._synthesize_for_mode(
                        text=reply_text,
                        tts_mode=tts_mode,
                        tts_provider_id=tts_provider_id,
                        tts_model=tts_model,
                        tts_voice=tts_voice,
                    )
                    if tts_res.provider_id not in ("disabled", "browser_speech_synthesis"):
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
                    provider_id="disabled",
                    fallback_browser_tts=False,
                    char_count=0,
                )

            session.state = "idle"
            await self._emit_voice_event(
                event_type="voice.session.completed",
                turn_id=tid,
                payload={
                    "state": "idle",
                    "delegated": bool(ceo_out.get("delegated")),
                    "ttsProvider": tts_res.provider_id,
                    "fallbackBrowserTts": tts_res.fallback_browser_tts,
                    "rawAudioPersisted": False,
                },
            )
            return {
                "turnId": tid,
                "state": "idle",
                "awaitingConfirmation": False,
                "transcript": clean_transcript,
                "language": (stt_res.language if stt_res else language_hint) or "auto",
                "reply": reply_text,
                "ceo": ceo_out,
                "stt": stt_meta,
                "tts": {
                    "audioBase64": tts_res.audio_base64,
                    "mimeType": tts_res.mime_type,
                    "providerId": tts_res.provider_id,
                    "model": tts_res.model,
                    "voice": tts_res.voice,
                    "fallbackBrowserTts": tts_res.fallback_browser_tts,
                    "charCount": tts_res.char_count,
                    "error": tts_res.error,
                },
                "rawAudioPersisted": False,
                "transcriptPersisted": persist_transcript,
            }
        except Exception as exc:
            session.state = "error"
            safe_err = redact_secrets(str(exc))
            await self._emit_voice_event(
                event_type="voice.session.error",
                turn_id=tid,
                payload={"error": safe_err},
            )
            raise
