"""P10-05 Voice Error reproduction, 13 audio edge cases, separated STT/TTS, BYO Vault TTS, and local model manager tests."""

from __future__ import annotations

import base64
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import struct
import sys
import tempfile
import unittest
import wave
from typing import Any

import httpx

PY_DIR = os.path.dirname(os.path.abspath(__file__))
if PY_DIR not in sys.path:
    sys.path.insert(0, PY_DIR)

from ceo_orchestrator import CeoOrchestrator  # noqa: E402
from delegation_service import DelegationService  # noqa: E402
from mailbox import MailboxService  # noqa: E402
from subagent_manager import SubagentManager  # noqa: E402
from test_voice_p7_07 import _MockStt, _VoiceStubSupervisor  # noqa: E402
import voice_models  # noqa: E402
from voice_models import (  # noqa: E402
    VoiceModelCatalogEntry,
    ModelArtifactSpec,
    VoiceModelManager,
    decode_and_normalize_wav_to_16k_mono,
    validate_safe_artifact_filename,
)
from voice_service import (  # noqa: E402
    ELEVENLABS_FREE_LIMIT_NOTE,
    FISH_AUDIO_TIER_NOTE,
    VoiceInteractionService,
    VoiceValidationError,
    validate_and_prepare_audio,
)


class _VaultVoiceStubSupervisor(_VoiceStubSupervisor):
    def __init__(self, ws: Path) -> None:
        super().__init__(ws)
        self.tts_secrets: dict[str, str] = {}

    async def get_tts_secret(self, provider_id: str, *, status_only: bool = False) -> dict[str, Any]:
        val = self.tts_secrets.get(provider_id)
        if not val:
            return {"hasSecret": False, "secret": None}
        if status_only:
            return {"status": {"providerId": provider_id, "hasSecret": True, "maskedHint": "••••1234"}}
        return {"hasSecret": True, "secret": val}


def _make_pcm_wav(sample_rate: int = 16000, duration_s: float = 0.4, channels: int = 1) -> bytes:
    buf = io.BytesIO()
    n_frames = int(sample_rate * duration_s)
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        frame = struct.pack("<" + ("h" * channels), *([1000] * channels))
        wf.writeframes(frame * n_frames)
    return buf.getvalue()


class P10_05VoiceTests(unittest.IsolatedAsyncioTestCase):
    async def test_audio_validation_reproduces_and_handles_all_edge_cases(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            sup = _VaultVoiceStubSupervisor(Path(td))
            sub_mgr = SubagentManager(supervisor=sup)
            ceo = CeoOrchestrator(
                supervisor=sup,
                subagents=sub_mgr,
                delegation=DelegationService(supervisor=sup, subagents=sub_mgr, mailbox=MailboxService(sup)),
            )
            voice = VoiceInteractionService(supervisor=sup, ceo_orchestrator=ceo, stt_provider=_MockStt("hello"))

            # 1. Empty transcript and empty audio raises structured VoiceValidationError (not opaque 500)
            with self.assertRaises(VoiceValidationError) as ctx1:
                await voice.handle_voice_turn(workspace_root=td, transcript_text="   ", audio_base64=None)
            self.assertTrue(ctx1.exception.recovery_hint)

            # 2. Malformed base64 (binascii.Error -> VoiceValidationError)
            with self.assertRaises(VoiceValidationError):
                validate_and_prepare_audio("!!!not_base64!!!", "audio/wav")

            # 3. Very short raw bytes (<24 bytes)
            with self.assertRaises(VoiceValidationError):
                validate_and_prepare_audio(base64.b64encode(b"tiny").decode("ascii"), "audio/webm")

            # 4. Very short WAV duration (<0.12s)
            short_wav = _make_pcm_wav(sample_rate=16000, duration_s=0.05)
            with self.assertRaises(VoiceValidationError):
                validate_and_prepare_audio(base64.b64encode(short_wav).decode("ascii"), "audio/wav")

            # 5. Invalid/corrupt WAV container
            corrupt_wav = b"RIFF" + b"\x00" * 80
            with self.assertRaises(VoiceValidationError):
                validate_and_prepare_audio(base64.b64encode(corrupt_wav).decode("ascii"), "audio/wav")

            # 6. Unsupported sample rate (1000 Hz)
            low_sr_wav = _make_pcm_wav(sample_rate=1000, duration_s=0.4)
            with self.assertRaises(VoiceValidationError):
                validate_and_prepare_audio(base64.b64encode(low_sr_wav).decode("ascii"), "audio/wav")

            # 7. Resamples 48 kHz stereo PCM cleanly to 16 kHz mono WAV
            stereo_48k = _make_pcm_wav(sample_rate=48000, duration_s=0.4, channels=2)
            norm_wav, dur_s, out_sr = decode_and_normalize_wav_to_16k_mono(stereo_48k)
            self.assertEqual(out_sr, 16000)
            self.assertGreater(dur_s, 0.35)
            with wave.open(io.BytesIO(norm_wav), "rb") as wf:
                self.assertEqual(wf.getnchannels(), 1)
                self.assertEqual(wf.getframerate(), 16000)

            # 8. Oversized payload > 16 MiB rejected cleanly
            huge_b64 = "A" * (16 * 1024 * 1024 + 8)
            with self.assertRaises(VoiceValidationError):
                validate_and_prepare_audio(huge_b64, "audio/wav")

    @unittest.skipUnless(
        importlib.util.find_spec("av") is not None and importlib.util.find_spec("numpy") is not None,
        "Optional PyAV/NumPy voice dependencies not installed",
    )
    def test_compressed_ogg_opus_audio_decode_via_pyav(self) -> None:
        # 9. Compressed container (OGG/Opus via PyAV without deprecated metadata_errors kwarg) decodes to 16kHz float32
        import av
        import numpy as np
        from voice_models import decode_audio_bytes_to_float32_16k_mono

        ogg_buf = io.BytesIO()
        with av.open(ogg_buf, mode="w", format="ogg") as out_c:
            stream = out_c.add_stream("libopus", rate=48000)
            pcm = np.zeros((1, 960), dtype=np.float32)
            for _ in range(15):
                frame = av.AudioFrame.from_ndarray(pcm, format="fltp", layout="mono")
                frame.sample_rate = 48000
                for pkt in stream.encode(frame):
                    out_c.mux(pkt)
            for pkt in stream.encode(None):
                out_c.mux(pkt)
        decoded_arr, decoded_dur = decode_audio_bytes_to_float32_16k_mono(ogg_buf.getvalue(), "audio/ogg")
        self.assertGreater(decoded_dur, 0.15)
        self.assertEqual(decoded_arr.dtype.name, "float32")

    async def test_separated_stt_and_tts_plus_fish_audio_and_elevenlabs_mocks(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            sup = _VaultVoiceStubSupervisor(Path(td))
            sup.tts_secrets["fish_audio"] = "fish-vault-secret-xyz"
            sup.tts_secrets["elevenlabs"] = "xi-vault-secret-abc"

            def _mock_handler(request: httpx.Request) -> httpx.Response:
                url = str(request.url)
                if "api.fish.audio/model" in url:
                    self.assertEqual(request.headers.get("Authorization"), "Bearer fish-vault-secret-xyz")
                    return httpx.Response(200, json={"items": [{"_id": "fish_v1", "title": "Aarav Calm", "languages": ["en", "hi"]}]})
                if "api.fish.audio/v1/tts" in url:
                    self.assertEqual(request.headers.get("model"), "s3-pro-free")
                    return httpx.Response(200, content=b"ID3_FISH_MP3_MOCK")
                if "api.elevenlabs.io/v1/voices" in url:
                    self.assertEqual(request.headers.get("xi-api-key"), "xi-vault-secret-abc")
                    return httpx.Response(
                        200,
                        json={
                            "voices": [
                                {"voice_id": "v_premade", "name": "Rachel", "category": "premade"},
                                {"voice_id": "v_lib", "name": "Community Lib", "category": "voice_library"},
                            ]
                        },
                    )
                if "api.elevenlabs.io/v1/user/subscription" in url:
                    return httpx.Response(200, json={"tier": "free", "character_limit": 10000, "character_count": 200})
                if "api.elevenlabs.io/v1/text-to-speech/v_premade" in url:
                    return httpx.Response(200, content=b"ID3_ELEVEN_MP3_MOCK")
                if "api.elevenlabs.io/v1/text-to-speech/v_quota_fail" in url:
                    return httpx.Response(429, text="quota exceeded")
                return httpx.Response(404)

            transport = httpx.MockTransport(_mock_handler)
            sub_mgr = SubagentManager(supervisor=sup)
            ceo = CeoOrchestrator(
                supervisor=sup,
                subagents=sub_mgr,
                delegation=DelegationService(supervisor=sup, subagents=sub_mgr, mailbox=MailboxService(sup)),
            )
            voice = VoiceInteractionService(
                supervisor=sup,
                ceo_orchestrator=ceo,
                stt_provider=_MockStt("Atlas, open AtelierOS on my Desktop"),
                http_transport=transport,
            )

            fish_voices = await voice.list_tts_account_voices("fish_audio")
            self.assertEqual(fish_voices["voices"][0]["id"], "fish_v1")
            self.assertEqual(fish_voices["tierNote"], FISH_AUDIO_TIER_NOTE)

            eleven_voices = await voice.list_tts_account_voices("elevenlabs")
            self.assertEqual(eleven_voices["tier"], "free")
            self.assertEqual(eleven_voices["tierNote"], ELEVENLABS_FREE_LIMIT_NOTE)
            lib_entry = next(v for v in eleven_voices["voices"] if v["id"] == "v_lib")
            self.assertTrue(lib_entry["restrictedOnFreeApi"])

            # TTS Disabled does NOT require credentials or synthesize audio
            off_res = await voice.handle_voice_turn(
                workspace_root=td,
                transcript_text="Say status clearly",
                stt_mode="text_only",
                tts_mode="disabled",
            )
            self.assertEqual(off_res["tts"]["providerId"], "disabled")
            self.assertIsNone(off_res["tts"]["audioBase64"])

            # Fish Audio TTS test synthesis using Vault secret (separated from STT!)
            fish_prev = await voice.synthesize_preview(
                tts_mode="fish_audio",
                text="Build verified.",
                tts_model="s3-pro-free",
                tts_voice="fish_v1",
            )
            self.assertEqual(base64.b64decode(fish_prev["audioBase64"]), b"ID3_FISH_MP3_MOCK")

            # ElevenLabs TTS quota failure returns honest error / fallback without crashing turn
            turn_quota_fail = await voice.handle_voice_turn(
                workspace_root=td,
                transcript_text="Status update",
                tts_mode="elevenlabs",
                tts_voice="v_quota_fail",
            )
            self.assertIn("429", turn_quota_fail["tts"]["error"])
            self.assertTrue(turn_quota_fail["tts"]["fallbackBrowserTts"])

            # Valid ElevenLabs synthesis
            eleven_prev = await voice.synthesize_preview(
                tts_mode="elevenlabs",
                text="Tests passed.",
                tts_voice="v_premade",
            )
            self.assertEqual(base64.b64decode(eleven_prev["audioBase64"]), b"ID3_ELEVEN_MP3_MOCK")

    async def test_optional_model_downloader_safety_integrity_cancel_and_delete(self) -> None:
        # Reject executable payloads (.py, .exe)
        with self.assertRaises(ValueError):
            validate_safe_artifact_filename("run.py")
        with self.assertRaises(ValueError):
            validate_safe_artifact_filename("../evil.bin")

        with tempfile.TemporaryDirectory() as td:
            payload_bytes = b'{"model":"test"}\n'
            sha256_hex = hashlib.sha256(payload_bytes).hexdigest()

            test_entry = VoiceModelCatalogEntry(
                id="test-safe-stt",
                name="Test STT",
                purpose="stt",
                engine="faster-whisper",
                languages=["en", "hi"],
                source_label="MockHF",
                source_url="https://example.invalid",
                license="MIT",
                download_bytes=len(payload_bytes),
                hardware_recommendation="CPU",
                quantization="INT8",
                runtime_supported=False,
                status_note="Test entry",
                artifacts=(
                    ModelArtifactSpec(
                        filename="config.json",
                        url="https://mock.hf/config.json",
                        expected_bytes=len(payload_bytes),
                        sha256=sha256_hex,
                    ),
                ),
            )
            voice_models.CURATED_VOICE_MODELS = (*voice_models.CURATED_VOICE_MODELS, test_entry)
            voice_models.CATALOG_BY_ID[test_entry.id] = test_entry

            def _hf_handler(request: httpx.Request) -> httpx.Response:
                return httpx.Response(200, content=payload_bytes)

            mgr = VoiceModelManager(
                models_dir=Path(td) / "voice_models",
                http_transport=httpx.MockTransport(_hf_handler),
            )
            # Zero models downloaded or loaded at startup
            initial = mgr.list_models()["models"]
            self.assertFalse(any(m["loaded"] for m in initial))

            installed_info = await mgr.download_and_install_sync("test-safe-stt")
            self.assertTrue(installed_info["installed"])
            self.assertEqual(installed_info["downloadState"], "installed")
            self.assertTrue((Path(td) / "voice_models" / "test-safe-stt" / "config.json").is_file())

            # Deleting removes files cleanly without breaking manager
            mgr.delete_model("test-safe-stt")
            self.assertFalse((Path(td) / "voice_models" / "test-safe-stt").exists())
            after = next(m for m in mgr.list_models()["models"] if m["id"] == "test-safe-stt")
            self.assertFalse(after["installed"])

            # transcribe_only=True returns editable transcript before dispatching CEO turn
            sup = _VaultVoiceStubSupervisor(Path(td))
            sub_mgr = SubagentManager(supervisor=sup)
            ceo = CeoOrchestrator(
                supervisor=sup,
                subagents=sub_mgr,
                delegation=DelegationService(
                    supervisor=sup,
                    subagents=sub_mgr,
                    mailbox=MailboxService(sup),
                ),
            )
            voice = VoiceInteractionService(
                supervisor=sup,
                ceo_orchestrator=ceo,
                stt_provider=_MockStt("open AtelierOS and delete dist"),
            )
            wav_ok = base64.b64encode(_make_pcm_wav(sample_rate=16000, duration_s=0.4)).decode("ascii")
            preview_turn = await voice.handle_voice_turn(
                workspace_root=td,
                audio_base64=wav_ok,
                audio_mime_type="audio/wav",
                stt_provider_id="openai",
                transcribe_only=True,
            )
            self.assertTrue(preview_turn["awaitingConfirmation"])
            self.assertIsNone(preview_turn["ceo"])
            self.assertEqual(preview_turn["transcript"], "open AtelierOS and delete dist")
            self.assertIsNotNone(preview_turn["stt"])


if __name__ == "__main__":
    unittest.main()
