"""Optional, user-initiated speech model manager & offline Whisper/audio utilities (P10-05)."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
import gc
import hashlib
import io
import os
from pathlib import Path
import shutil
import struct
import threading
import time
from typing import Any
import wave

import httpx

ALLOWED_ARTIFACT_EXTENSIONS = {".bin", ".json", ".txt", ".safetensors", ".onnx"}


@dataclass(frozen=True)
class ModelArtifactSpec:
    filename: str
    url: str
    expected_bytes: int
    sha1_oid: str | None = None
    sha256: str | None = None


@dataclass(frozen=True)
class VoiceModelCatalogEntry:
    id: str
    name: str
    purpose: str  # "stt" | "tts"
    engine: str
    languages: list[str]
    source_label: str
    source_url: str
    license: str
    download_bytes: int
    hardware_recommendation: str
    quantization: str
    runtime_supported: bool
    status_note: str
    default_selected: bool = False
    artifacts: tuple[ModelArtifactSpec, ...] = ()


CURATED_VOICE_MODELS: tuple[VoiceModelCatalogEntry, ...] = (
    VoiceModelCatalogEntry(
        id="whisper-base",
        name="Whisper Base Multilingual",
        purpose="stt",
        engine="faster-whisper",
        languages=["en", "hi", "hi-en (code-switch)", "99+ languages"],
        source_label="HuggingFace Systran/faster-whisper-base",
        source_url="https://huggingface.co/Systran/faster-whisper-base",
        license="MIT",
        download_bytes=147_882_941,
        hardware_recommendation="CPU (4+ cores, ~380 MB RAM) — Balanced starter option",
        quantization="CTranslate2 INT8 / FP16",
        runtime_supported=True,
        status_note="Supports English, Hindi, and Hinglish code-switching offline.",
        default_selected=True,
        artifacts=(
            ModelArtifactSpec(
                filename="config.json",
                url="https://huggingface.co/Systran/faster-whisper-base/resolve/main/config.json",
                expected_bytes=2309,
                sha1_oid="867cf1a0fece1394e01d55e287ba2f09a577c046",
            ),
            ModelArtifactSpec(
                filename="tokenizer.json",
                url="https://huggingface.co/Systran/faster-whisper-base/resolve/main/tokenizer.json",
                expected_bytes=2203239,
                sha1_oid="7818adb6de9fa3064d3ff81226fdd675be1f6344",
            ),
            ModelArtifactSpec(
                filename="vocabulary.txt",
                url="https://huggingface.co/Systran/faster-whisper-base/resolve/main/vocabulary.txt",
                expected_bytes=459861,
                sha1_oid="c9074644d9d1205686f16d411564729461324b75",
            ),
            ModelArtifactSpec(
                filename="model.bin",
                url="https://huggingface.co/Systran/faster-whisper-base/resolve/main/model.bin",
                expected_bytes=145217532,
                sha1_oid="433870823f3f64fd6baaec3f61319124ba5033fd",
            ),
        ),
    ),
    VoiceModelCatalogEntry(
        id="whisper-small",
        name="Whisper Small Multilingual",
        purpose="stt",
        engine="faster-whisper",
        languages=["en", "hi", "hi-en (stronger Hinglish)", "99+ languages"],
        source_label="HuggingFace Systran/faster-whisper-small",
        source_url="https://huggingface.co/Systran/faster-whisper-small",
        license="MIT",
        download_bytes=486_212_372,
        hardware_recommendation="CPU (8+ cores / 1 GB+ RAM free) — Higher Hinglish/technical accuracy",
        quantization="CTranslate2 INT8",
        runtime_supported=True,
        status_note="Higher accuracy on mixed Hindi-English and technical coding identifiers.",
        artifacts=(
            ModelArtifactSpec(
                filename="config.json",
                url="https://huggingface.co/Systran/faster-whisper-small/resolve/main/config.json",
                expected_bytes=2370,
                sha1_oid="e5047537059bd8f182d9ca64c470201585015187",
            ),
            ModelArtifactSpec(
                filename="tokenizer.json",
                url="https://huggingface.co/Systran/faster-whisper-small/resolve/main/tokenizer.json",
                expected_bytes=2203239,
                sha1_oid="7818adb6de9fa3064d3ff81226fdd675be1f6344",
            ),
            ModelArtifactSpec(
                filename="vocabulary.txt",
                url="https://huggingface.co/Systran/faster-whisper-small/resolve/main/vocabulary.txt",
                expected_bytes=459861,
                sha1_oid="c9074644d9d1205686f16d411564729461324b75",
            ),
            ModelArtifactSpec(
                filename="model.bin",
                url="https://huggingface.co/Systran/faster-whisper-small/resolve/main/model.bin",
                expected_bytes=483546902,
                sha1_oid="504a7fe023f19460564a623887a9f77ea53ac708",
            ),
        ),
    ),
    VoiceModelCatalogEntry(
        id="mithi-tiny",
        name="Mithi Tiny (Indic + English)",
        purpose="tts",
        engine="mithi-safetensors",
        languages=["hi", "en", "bn", "gu", "kn", "ml", "mr", "or", "pa", "ta", "te"],
        source_label="HuggingFace Oomni/mithi-tiny",
        source_url="https://huggingface.co/Oomni/mithi-tiny",
        license="Apache-2.0",
        download_bytes=9_904_480,
        hardware_recommendation="Lightweight CPU (~10 MB quantized weights)",
        quantization="INT8/INT4 safetensors",
        runtime_supported=False,
        status_note=(
            "Model card audited (Apache-2.0, 2 voices, 11 Indian languages + EN). Upstream repo lacks official ONNX weights "
            "and ships custom run.py (blocked by AtelierOS safe-artifact policy); configure Fish Audio / ElevenLabs / System Speech for live TTS."
        ),
        artifacts=(
            ModelArtifactSpec(
                filename="config.json",
                url="https://huggingface.co/Oomni/mithi-tiny/resolve/main/config.json",
                expected_bytes=3775,
                sha1_oid="4c7a999b0ef3277ffc02358e68c4029b3e49eb84",
            ),
            ModelArtifactSpec(
                filename="chars.json",
                url="https://huggingface.co/Oomni/mithi-tiny/resolve/main/chars.json",
                expected_bytes=4317,
                sha1_oid="92fe1703a23aa3fb2f7d37b64e64d9468c1cb6f5",
            ),
            ModelArtifactSpec(
                filename="decoder.safetensors",
                url="https://huggingface.co/Oomni/mithi-tiny/resolve/main/decoder.safetensors",
                expected_bytes=6556524,
                sha1_oid="449b2d881dd9cba25e7aac34bdd1bbc3f9e4875c",
            ),
            ModelArtifactSpec(
                filename="word_encoder.safetensors",
                url="https://huggingface.co/Oomni/mithi-tiny/resolve/main/word_encoder.safetensors",
                expected_bytes=459364,
                sha1_oid="5b35c567640d77bb089074657a5fe7d19ceaea59",
            ),
            ModelArtifactSpec(
                filename="writer.safetensors",
                url="https://huggingface.co/Oomni/mithi-tiny/resolve/main/writer.safetensors",
                expected_bytes=2880500,
                sha1_oid="876f3f042e63dbc1f29db29850c70a4fda1c25d1",
            ),
        ),
    ),
    VoiceModelCatalogEntry(
        id="kokoro-82m",
        name="Kokoro-82M (English/Global — Non-Hindi)",
        purpose="tts",
        engine="kokoro-weights",
        languages=["en", "fr", "es", "ja", "zh"],
        source_label="HuggingFace hexgrad/Kokoro-82M",
        source_url="https://huggingface.co/hexgrad/Kokoro-82M",
        license="Apache-2.0",
        download_bytes=327_214_577,
        hardware_recommendation="CPU / ONNX (~327 MB); English-only / non-Hindi voice packs",
        quantization="FP32 checkpoint",
        runtime_supported=False,
        status_note="Verified Apache-2.0 (~327 MB), does NOT cover Hindi or Hinglish.",
        artifacts=(),
    ),
)

CATALOG_BY_ID: dict[str, VoiceModelCatalogEntry] = {m.id: m for m in CURATED_VOICE_MODELS}


def resolve_voice_models_root() -> Path:
    explicit = (os.environ.get("ATELIER_VOICE_MODELS_DIR") or "").strip()
    if explicit:
        return Path(explicit)
    data_override = (os.environ.get("ATELIEROS_DATA_DIR") or "").strip()
    if data_override:
        return Path(data_override) / "voice_models"
    appdata = (os.environ.get("APPDATA") or "").strip()
    if appdata:
        return Path(appdata) / "com.atelieros.desktop" / "voice_models"
    return Path.home() / ".atelier-os" / "voice_models"


def validate_safe_artifact_filename(filename: str) -> str:
    clean = filename.strip()
    if "/" in clean or "\\" in clean or ".." in clean or not clean:
        raise ValueError(f"Unsafe artifact filename '{filename}'")
    ext = Path(clean).suffix.lower()
    if ext not in ALLOWED_ARTIFACT_EXTENSIONS:
        raise ValueError(
            f"Security policy blocks executable or unverified voice artifact '{clean}' (extension '{ext}')"
        )
    return clean


@dataclass
class ModelRuntimeState:
    download_state: str = "idle"  # idle | downloading | verifying | installed | error | cancelled
    progress_bytes: int = 0
    total_bytes: int = 0
    error: str | None = None
    loaded: bool = False
    cancel_event: threading.Event = field(default_factory=threading.Event)
    active_task: asyncio.Task[Any] | None = None


def decode_and_normalize_wav_to_16k_mono(wav_bytes: bytes) -> tuple[bytes, float, int]:
    """Validate WAV container, check duration & sample rate bounds, and resample to 16 kHz PCM16 mono."""
    arr, duration_s, sample_rate = decode_wav_to_float32_16k_mono(wav_bytes)
    if duration_s < 0.12 or arr.size == 0:
        return b"", duration_s, sample_rate

    import numpy as np
    pcm16 = np.clip(arr * 32767.0, -32768, 32767).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as out_wf:
        out_wf.setnchannels(1)
        out_wf.setsampwidth(2)
        out_wf.setframerate(16000)
        out_wf.writeframes(pcm16.tobytes())
    return buf.getvalue(), duration_s, 16000


def decode_wav_to_float32_16k_mono(wav_bytes: bytes) -> tuple[Any, float, int]:
    """Validate WAV container, normalize channels & sample rate, and return (float32_16k_mono, duration_s, sample_rate)."""
    if len(wav_bytes) < 44:
        raise ValueError("WAV audio header is incomplete or truncated")
    import numpy as np
    try:
        with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
            channels = wf.getnchannels()
            sample_width = wf.getsampwidth()
            sample_rate = wf.getframerate()
            frame_count = wf.getnframes()
            if channels < 1 or channels > 8:
                raise ValueError(f"Unsupported WAV channel count ({channels}); expected 1-8")
            if sample_width not in (1, 2, 4):
                raise ValueError(f"Unsupported PCM sample width ({sample_width * 8}-bit)")
            if sample_rate < 8000 or sample_rate > 192000:
                raise ValueError(
                    f"Unsupported sample rate ({sample_rate} Hz); supported range is 8000-192000 Hz"
                )
            duration_s = frame_count / float(sample_rate)
            raw_frames = wf.readframes(frame_count)
    except wave.Error as exc:
        raise ValueError(f"Corrupt or unreadable WAV audio stream: {exc}") from exc

    if duration_s < 0.12 or len(raw_frames) == 0:
        return np.zeros((0,), dtype=np.float32), duration_s, sample_rate

    if sample_width == 2:
        arr = np.frombuffer(raw_frames, dtype=np.int16).astype(np.float32) / 32768.0
    elif sample_width == 1:
        arr = (np.frombuffer(raw_frames, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    else:
        arr = np.frombuffer(raw_frames, dtype=np.int32).astype(np.float32) / 2147483648.0

    if channels > 1:
        arr = arr.reshape(-1, channels).mean(axis=1)

    if sample_rate != 16000 and len(arr) >= 2:
        target_len = max(1, int(round(len(arr) * 16000.0 / float(sample_rate))))
        x_old = np.linspace(0.0, 1.0, num=len(arr), endpoint=False)
        x_new = np.linspace(0.0, 1.0, num=target_len, endpoint=False)
        arr = np.interp(x_new, x_old, arr).astype(np.float32)

    return arr.astype(np.float32), duration_s, 16000


def decode_audio_bytes_to_float32_16k_mono(audio_bytes: bytes, mime_type: str = "audio/wav") -> tuple[Any, float]:
    """Decode WAV or WebM/Opus/Ogg audio directly to 16 kHz mono float32 ndarray (avoids PyAV 19 metadata_errors incompatibility)."""
    if "wav" in (mime_type or "").lower() or audio_bytes[:4] == b"RIFF":
        arr, dur, _ = decode_wav_to_float32_16k_mono(audio_bytes)
        return arr, dur

    import av
    import numpy as np

    try:
        resampler = av.AudioResampler(format="flt", layout="mono", rate=16000)
        chunks: list[np.ndarray] = []
        with av.open(io.BytesIO(audio_bytes), mode="r") as container:
            audio_streams = [s for s in container.streams if s.type == "audio"]
            if not audio_streams:
                raise ValueError("Audio container contains no audio stream")
            stream = audio_streams[0]
            for frame in container.decode(stream):
                for out_frame in resampler.resample(frame):
                    chunks.append(out_frame.to_ndarray().reshape(-1))
            for out_frame in resampler.resample(None):
                chunks.append(out_frame.to_ndarray().reshape(-1))
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"Unsupported or corrupt recorded audio stream ({mime_type}): {exc}") from exc

    if not chunks:
        return np.zeros((0,), dtype=np.float32), 0.0
    arr = np.concatenate(chunks).astype(np.float32)
    return arr, float(len(arr)) / 16000.0


class VoiceModelManager:
    """Manages optional external voice model downloads, verification, lazy loading, and unloading."""

    def __init__(self, models_dir: Path | None = None, http_transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._root_override = models_dir
        self._http_transport = http_transport
        self._states: dict[str, ModelRuntimeState] = {}
        self._loaded_whisper: dict[str, Any] = {}
        self._lock = threading.Lock()

    @property
    def root_dir(self) -> Path:
        return self._root_override or resolve_voice_models_root()

    def _model_dir(self, model_id: str) -> Path:
        return self.root_dir / model_id

    def _state(self, model_id: str) -> ModelRuntimeState:
        return self._states.setdefault(model_id, ModelRuntimeState())

    def _is_installed_on_disk(self, entry: VoiceModelCatalogEntry) -> tuple[bool, int]:
        d = self._model_dir(entry.id)
        if not d.is_dir():
            return False, 0
        total = 0
        for art in entry.artifacts:
            fp = d / art.filename
            if not fp.is_file():
                return False, total
            total += fp.stat().st_size
        if not entry.artifacts:
            return False, 0
        return True, total

    def list_models(self) -> dict[str, Any]:
        items: list[dict[str, Any]] = []
        for entry in CURATED_VOICE_MODELS:
            installed, installed_bytes = self._is_installed_on_disk(entry)
            st = self._state(entry.id)
            effective_state = "installed" if installed and st.download_state in ("idle", "installed") else st.download_state
            items.append(
                {
                    "id": entry.id,
                    "name": entry.name,
                    "purpose": entry.purpose,
                    "engine": entry.engine,
                    "languages": entry.languages,
                    "sourceLabel": entry.source_label,
                    "sourceUrl": entry.source_url,
                    "license": entry.license,
                    "downloadBytes": entry.download_bytes,
                    "installedBytes": installed_bytes,
                    "hardwareRecommendation": entry.hardware_recommendation,
                    "quantization": entry.quantization,
                    "runtimeSupported": entry.runtime_supported,
                    "statusNote": entry.status_note,
                    "defaultSelected": entry.default_selected,
                    "installed": installed,
                    "loaded": entry.id in self._loaded_whisper,
                    "downloadState": effective_state,
                    "progressBytes": st.progress_bytes,
                    "totalBytes": st.total_bytes or entry.download_bytes,
                    "error": st.error,
                }
            )
        return {
            "modelsDir": str(self.root_dir),
            "models": items,
        }

    def start_download(self, model_id: str) -> dict[str, Any]:
        entry = CATALOG_BY_ID.get(model_id)
        if entry is None:
            raise ValueError(f"Unknown voice model '{model_id}'")
        if not entry.artifacts:
            raise ValueError(
                f"Model '{entry.name}' has no vetted direct download artifacts configured ({entry.status_note})"
            )
        st = self._state(model_id)
        if st.active_task and not st.active_task.done():
            return {"ok": True, "modelId": model_id, "downloadState": st.download_state}
        st.cancel_event.clear()
        st.error = None
        st.download_state = "downloading"
        st.progress_bytes = 0
        st.total_bytes = sum(a.expected_bytes for a in entry.artifacts)
        st.active_task = asyncio.create_task(self._download_worker(entry, st))
        return {"ok": True, "modelId": model_id, "downloadState": st.download_state}

    async def download_and_install_sync(self, model_id: str) -> dict[str, Any]:
        entry = CATALOG_BY_ID.get(model_id)
        if entry is None:
            raise ValueError(f"Unknown voice model '{model_id}'")
        if not entry.artifacts:
            raise ValueError(f"Model '{entry.name}' does not define direct weights")
        st = self._state(model_id)
        st.cancel_event.clear()
        st.error = None
        st.download_state = "downloading"
        st.progress_bytes = 0
        st.total_bytes = sum(a.expected_bytes for a in entry.artifacts)
        await self._download_worker(entry, st)
        return next(m for m in self.list_models()["models"] if m["id"] == model_id)

    async def _download_worker(self, entry: VoiceModelCatalogEntry, st: ModelRuntimeState) -> None:
        stage_dir = self.root_dir / f".stage_{entry.id}"
        final_dir = self._model_dir(entry.id)
        try:
            self.root_dir.mkdir(parents=True, exist_ok=True)
            stage_dir.mkdir(parents=True, exist_ok=True)
            cumulative_completed = 0

            async with httpx.AsyncClient(
                follow_redirects=True,
                timeout=httpx.Timeout(30.0, read=60.0),
                transport=self._http_transport,
            ) as client:
                for art in entry.artifacts:
                    safe_name = validate_safe_artifact_filename(art.filename)
                    part_path = stage_dir / f"{safe_name}.part"
                    dest_path = stage_dir / safe_name

                    if dest_path.is_file() and dest_path.stat().st_size == art.expected_bytes:
                        cumulative_completed += art.expected_bytes
                        st.progress_bytes = cumulative_completed
                        continue

                    existing_len = part_path.stat().st_size if part_path.is_file() else 0
                    headers = {"User-Agent": "AtelierOS/1.0"}
                    mode = "wb"
                    if existing_len > 0 and existing_len < art.expected_bytes:
                        headers["Range"] = f"bytes={existing_len}-"
                        mode = "ab"

                    async with client.stream("GET", art.url, headers=headers) as resp:
                        if resp.status_code == 206 and mode == "ab":
                            written = existing_len
                        elif 200 <= resp.status_code < 300:
                            mode = "wb"
                            written = 0
                        else:
                            raise RuntimeError(
                                f"Download HTTP {resp.status_code} for {safe_name}"
                            )

                        with open(part_path, mode) as fh:
                            async for chunk in resp.aiter_bytes(chunk_size=65536):
                                if st.cancel_event.is_set():
                                    st.download_state = "cancelled"
                                    return
                                if chunk:
                                    fh.write(chunk)
                                    written += len(chunk)
                                    st.progress_bytes = cumulative_completed + written

                    st.download_state = "verifying"
                    actual_size = part_path.stat().st_size
                    if art.expected_bytes > 0 and actual_size != art.expected_bytes:
                        part_path.unlink(missing_ok=True)
                        raise ValueError(
                            f"Size mismatch for {safe_name}: expected {art.expected_bytes} B, got {actual_size} B"
                        )
                    if art.sha256:
                        h = hashlib.sha256()
                        with open(part_path, "rb") as fh:
                            for block in iter(lambda: fh.read(65536), b""):
                                h.update(block)
                        if h.hexdigest().lower() != art.sha256.lower():
                            part_path.unlink(missing_ok=True)
                            raise ValueError(f"SHA-256 checksum mismatch for {safe_name}")
                    if art.sha1_oid and not art.sha256:
                        # HuggingFace non-LFS tree oids are Git blob hashes ("blob {len}\0" + content) or raw LFS SHA-256; check if raw or git-blob matches cleanly
                        raw_sha1 = hashlib.sha1()
                        git_blob = hashlib.sha1(f"blob {actual_size}\0".encode("ascii"))
                        with open(part_path, "rb") as fh:
                            for block in iter(lambda: fh.read(65536), b""):
                                raw_sha1.update(block)
                                git_blob.update(block)
                        exp = art.sha1_oid.lower()
                        if raw_sha1.hexdigest().lower() != exp and git_blob.hexdigest().lower() != exp:
                            part_path.unlink(missing_ok=True)
                            raise ValueError(f"Integrity checksum mismatch for {safe_name}")

                    os.replace(part_path, dest_path)
                    cumulative_completed += actual_size
                    st.progress_bytes = cumulative_completed
                    st.download_state = "downloading"

            # Atomic swap once every artifact verified
            if final_dir.exists():
                backup_dir = self.root_dir / f".old_{entry.id}_{int(time.time())}"
                os.replace(final_dir, backup_dir)
                shutil.rmtree(backup_dir, ignore_errors=True)
            os.replace(stage_dir, final_dir)
            st.download_state = "installed"
            st.error = None
        except asyncio.CancelledError:
            st.download_state = "cancelled"
        except Exception as exc:
            st.download_state = "error"
            st.error = str(exc)

    def cancel_download(self, model_id: str) -> bool:
        st = self._state(model_id)
        st.cancel_event.set()
        if st.active_task and not st.active_task.done():
            st.active_task.cancel()
        st.download_state = "cancelled"
        return True

    def load_model(self, model_id: str) -> dict[str, Any]:
        entry = CATALOG_BY_ID.get(model_id)
        if entry is None:
            raise ValueError(f"Unknown voice model '{model_id}'")
        if not entry.runtime_supported:
            raise ValueError(f"Model '{entry.name}' cannot be loaded into local inference: {entry.status_note}")
        installed, _ = self._is_installed_on_disk(entry)
        if not installed:
            raise ValueError(f"Model '{entry.name}' is not downloaded yet.")
        with self._lock:
            if model_id not in self._loaded_whisper:
                from faster_whisper import WhisperModel
                self._loaded_whisper[model_id] = WhisperModel(
                    str(self._model_dir(model_id)),
                    device="cpu",
                    compute_type="int8",
                    local_files_only=True,
                )
        return {"ok": True, "modelId": model_id, "loaded": True}

    def unload_model(self, model_id: str | None = None) -> dict[str, Any]:
        with self._lock:
            if model_id is None:
                removed = list(self._loaded_whisper.keys())
                self._loaded_whisper.clear()
            else:
                removed = [model_id] if model_id in self._loaded_whisper else []
                self._loaded_whisper.pop(model_id, None)
        gc.collect()
        return {"ok": True, "unloaded": removed}

    def delete_model(self, model_id: str) -> dict[str, Any]:
        self.cancel_download(model_id)
        self.unload_model(model_id)
        target = self._model_dir(model_id)
        stage = self.root_dir / f".stage_{model_id}"
        if target.exists():
            shutil.rmtree(target, ignore_errors=True)
        if stage.exists():
            shutil.rmtree(stage, ignore_errors=True)
        st = self._state(model_id)
        st.download_state = "idle"
        st.progress_bytes = 0
        st.error = None
        return {"ok": True, "modelId": model_id, "deleted": True}

    def transcribe_local(
        self,
        *,
        audio_bytes: bytes,
        mime_type: str = "audio/wav",
        model_id: str | None = None,
        language_hint: str | None = None,
        prompt_hints: str | None = None,
    ) -> dict[str, Any]:
        chosen_id = model_id or next(
            (m.id for m in CURATED_VOICE_MODELS if m.purpose == "stt" and m.runtime_supported and self._is_installed_on_disk(m)[0]),
            None,
        )
        if not chosen_id:
            raise RuntimeError(
                "No local Whisper STT model is downloaded yet. Open Voice Setup to download Whisper Base or switch STT mode."
            )
        self.load_model(chosen_id)
        model = self._loaded_whisper[chosen_id]

        audio_arr, duration_s = decode_audio_bytes_to_float32_16k_mono(audio_bytes, mime_type)
        if duration_s < 0.12 or getattr(audio_arr, "size", 0) == 0:
            return {"text": "", "language": language_hint or "en", "model": chosen_id, "durationS": duration_s}

        lang_arg = None
        if language_hint in ("en", "hi"):
            lang_arg = language_hint
        segments, info = model.transcribe(
            audio_arr,
            language=lang_arg,
            initial_prompt=prompt_hints or "AtelierOS coding command, English, Hindi, Hinglish, project, git, OpenCode, Codex.",
            vad_filter=True,
        )
        text = " ".join(seg.text.strip() for seg in segments if seg.text.strip()).strip()
        return {
            "text": text,
            "language": getattr(info, "language", language_hint or "auto"),
            "model": chosen_id,
            "durationS": float(getattr(info, "duration", duration_s) or duration_s),
        }

