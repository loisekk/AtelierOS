# Phase 7 — CEO Voice Interaction Interface (`P7-07`)

- **Modules:** `client/atelier-planner/src/features/workspace/hooks/useVoice.ts`, `client/atelier-planner/src/features/workspace/components/TopBar.tsx`, `client/atelier-planner/src-tauri/src/lib.rs` (`MicPermissionGate`, `voice_arm_microphone`), `python_engine/voice_service.py`, `python_engine/main.py` (`/api/voice/turn`, `/api/voice/turn/{turn_id}/cancel`).

---

## 1. Architecture: Chained First + Optional Realtime Seam

Following OpenAI's official voice agent architecture guidance, AtelierOS implements a provider-neutral chained pipeline first while defining an optional `RealtimeVoiceProvider` protocol seam:

```text
Microphone (WebView2 permission-gated on Speak interaction)
    -> STT (OpenAI Whisper / gpt-4o-transcribe with Hindi/English hints, or Web Speech API fallback)
    -> CEO Root Agent Session (CeoOrchestrator — text & voice share same root session, tools, approvals, delegation)
    -> TTS (OpenAI gpt-4o-mini-tts / tts-1, or Browser SpeechSynthesis fallback)
    -> Audio Playback (instant Stop / Barge-in cancellation)
```

---

## 2. State Machine & Controls (`useVoice.ts` & `TopBar.tsx`)

- **States:** `idle`, `requesting_microphone`, `listening`, `transcribing`, `thinking`, `delegating`, `speaking`, `interrupted`, `error`.
- **Single Existing Entry Point:** Preserves the single `Speak` button in `TopBar` and opens a focused Voice drawer showing live state, live/recognized transcript, Hindi/English/Auto language selector, editable text fallback input (in case mic hardware/permissions or cloud STT keys are unavailable), CEO response text, delegation summary, separate STT/LLM/TTS usage attribution, external speech-processing disclosure, and Stop / Cancel / Mute Playback / Retry controls.

---

## 3. Windows WebView2 Permission & Hardware Release (`lib.rs`)

- `MicPermissionGate` (`Mutex<bool>`, default `false`) backs `tauri::Builder::on_permission_request`.
- `PermissionKind::Microphone` requests are denied by default and permitted (`Default` host prompt / WebView2 capability) **only** after the user explicitly clicks `Speak` (`armVoiceMicrophone(true)`).
- On stop, cancel, barge-in interrupt, error, or unmount, `useVoice.ts` stops all `MediaStreamTrack`s (`track.stop()`), cancels active `SpeechRecognition` / `SpeechSynthesis`, stops playback `<audio>`, clears mic arm state, and aborts in-flight HTTP turns (`/api/voice/turn/{turn_id}/cancel`).

---

## 4. Security, Privacy & Separate Usage Attribution

- **Same Security Pipeline:** Voice requests enter `CeoOrchestrator` identically to typed text — path canonicalization, deny-by-default `RunCapabilitySnapshot`, single-use `actionDigest` approvals, and workspace leases still block unauthorized commands or deletes.
- **No Raw Audio Persistence:** Audio buffers stay transient in memory only; persisted execution events (`voice.session.*`) and optional history transcripts are secret-redacted and never store raw WAV/WebM payloads.
- **Usage Split:** `VoiceTurnOutcome` reports `sttUsage`, `llmUsage`, and `ttsUsage` separately in `usage_ledger` without silently billing unconfigured providers.
