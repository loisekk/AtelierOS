import { useRef, useState, useCallback, useEffect } from 'react';
import {
  getDesktopSetting,
  isTauriDesktop,
  setDesktopSetting,
} from '../../../platform/desktopBridge';
import {
  armVoiceMicrophone,
  sendCeoVoiceTurn,
  type VoiceTurnResponse,
} from '../../../platform/orchestration';
import {
  loadVoicePreferencesFromStorage,
  resolveEffectiveSttConfig,
  resolveEffectiveTtsConfig,
  saveVoicePreferencesToStorage,
  VOICE_PREFS_SETTING_KEY,
  type VoicePreferences,
} from '../voice/voicePreferences';

export type CeoVoiceState =
  | 'idle'
  | 'requesting_microphone'
  | 'listening'
  | 'transcribing'
  | 'thinking'
  | 'delegating'
  | 'speaking'
  | 'interrupted'
  | 'error';

export type VoiceLanguageHint = 'hi-en' | 'en' | 'hi';

interface SpeechRecognitionResultItem {
  transcript: string;
}
interface SpeechRecognitionEventLike {
  results: ArrayLike<ArrayLike<SpeechRecognitionResultItem>>;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

type WindowWithSpeech = Window & {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
  webkitAudioContext?: typeof AudioContext;
};

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result ?? '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed encoding recorded audio'));
    reader.readAsDataURL(blob);
  });
}

export interface CeoVoiceControllerOptions {
  onQuickCommand?: (transcript: string) => boolean;
  onSpeakFallback?: (text: string, agentId?: string) => void;
  onNotify?: (msg: string) => void;
  onProjectResolved?: (project: {
    projectId?: string;
    displayName?: string;
    canonicalPath: string;
    projectType?: string;
    confidence?: number;
  }) => void;
  getCeoProviderConfig?: () => {
    providerId?: string | null;
    model?: string | null;
    sttProviderId?: string | null;
    ttsProviderId?: string | null;
    workspaceRoot?: string;
    persistTranscript?: boolean;
  };
  onDelegationComplete?: () => void;
}

export const useVoice = (
  onTranscriptOrOpts: ((text: string) => void) | CeoVoiceControllerOptions,
) => {
  const opts: CeoVoiceControllerOptions =
    typeof onTranscriptOrOpts === 'function'
      ? { onQuickCommand: (txt) => { onTranscriptOrOpts(txt); return true; } }
      : onTranscriptOrOpts;

  const [voicePrefs, setVoicePrefs] = useState<VoicePreferences>(() => {
    const rawSetting = isTauriDesktop() ? getDesktopSetting(VOICE_PREFS_SETTING_KEY) : '';
    if (rawSetting) {
      try {
        const parsed = JSON.parse(rawSetting) as Record<string, unknown>;
        return saveVoicePreferencesToStorage(parsed, true);
      } catch {
        // fall through to local storage helper
      }
    }
    return loadVoicePreferencesFromStorage(isTauriDesktop());
  });
  const [voiceState, setVoiceState] = useState<CeoVoiceState>('idle');
  const [languageHint, setLanguageHintState] = useState<VoiceLanguageHint>(voicePrefs.languageHint);
  const [lastTranscript, setLastTranscript] = useState('');
  const [pendingTranscript, setPendingTranscript] = useState<string | null>(null);
  const [lastReply, setLastReply] = useState('');
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastTurnInfo, setLastTurnInfo] = useState<VoiceTurnResponse | null>(null);

  const voicePrefsRef = useRef<VoicePreferences>(voicePrefs);
  useEffect(() => {
    voicePrefsRef.current = voicePrefs;
  }, [voicePrefs]);

  const updateVoicePrefs = useCallback((patch: Partial<VoicePreferences>) => {
    setVoicePrefs((prev) => {
      const next = saveVoicePreferencesToStorage({ ...prev, ...patch }, isTauriDesktop());
      voicePrefsRef.current = next;
      if (patch.languageHint) setLanguageHintState(next.languageHint);
      if (isTauriDesktop()) {
        setDesktopSetting(VOICE_PREFS_SETTING_KEY, JSON.stringify(next));
      }
      return next;
    });
    setLastError(null);
  }, []);

  const setLanguageHint = useCallback(
    (hint: VoiceLanguageHint) => {
      setLanguageHintState(hint);
      updateVoicePrefs({ languageHint: hint });
    },
    [updateVoicePrefs],
  );

  const dismissVoiceError = useCallback(() => {
    setLastError(null);
    setVoiceState((prev) => (prev === 'error' ? 'idle' : prev));
  }, []);

  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const dataArrayRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recognitionTranscriptRef = useRef<string>('');
  const playbackAudioRef = useRef<HTMLAudioElement | null>(null);
  const cancelledRef = useRef(false);
  const lastSubmissionRef = useRef<{ transcript?: string; audioB64?: string; mime?: string } | null>(null);
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  });

  const releaseHardwareMic = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    } catch {
      // ignore
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    void armVoiceMicrophone(false).catch(() => {});
    if (audioContextRef.current) {
      void audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    analyserRef.current = null;
    dataArrayRef.current = null;
  }, []);

  const stopPlayback = useCallback(() => {
    if (playbackAudioRef.current) {
      try {
        playbackAudioRef.current.pause();
        playbackAudioRef.current.currentTime = 0;
      } catch {
        // ignore
      }
      playbackAudioRef.current = null;
    }
    try {
      window.speechSynthesis?.cancel?.();
    } catch {
      // ignore
    }
    setVoiceState((prev) => (prev === 'speaking' ? 'idle' : prev));
  }, []);

  useEffect(() => {
    return () => {
      releaseHardwareMic();
      stopPlayback();
    };
  }, [releaseHardwareMic, stopPlayback]);

  const playAudioBase64 = useCallback(async (audioBase64: string, mimeType: string, fallbackText?: string, fallbackAgentId?: string) => {
    setVoiceState('speaking');
    const audio = new Audio(`data:${mimeType};base64,${audioBase64}`);
    playbackAudioRef.current = audio;
    audio.onended = () => setVoiceState('idle');
    audio.onerror = () => {
      if (fallbackText) optsRef.current.onSpeakFallback?.(fallbackText, fallbackAgentId);
      setVoiceState('idle');
    };
    await audio.play().catch(() => {
      if (fallbackText) optsRef.current.onSpeakFallback?.(fallbackText, fallbackAgentId);
      setVoiceState('idle');
    });
  }, []);

  const executeCeoVoiceTurn = useCallback(
    async (payload: { transcriptText?: string; audioBase64?: string; audioMimeType?: string; forceDispatch?: boolean }) => {
      if (cancelledRef.current) return;
      const transcript = (payload.transcriptText ?? '').trim();
      lastSubmissionRef.current = {
        transcript: transcript || undefined,
        audioB64: payload.audioBase64,
        mime: payload.audioMimeType,
      };

      if (transcript && optsRef.current.onQuickCommand?.(transcript)) {
        setLastTranscript(transcript);
        setPendingTranscript(null);
        setVoiceState('idle');
        return;
      }

      const prefs = voicePrefsRef.current;
      const cfg = optsRef.current.getCeoProviderConfig?.() ?? {};
      const sttCfg = resolveEffectiveSttConfig(prefs, cfg.sttProviderId ?? null);
      const ttsCfg = resolveEffectiveTtsConfig(prefs, cfg.ttsProviderId ?? null);
      const isAudioOnly = Boolean(payload.audioBase64 && !transcript);

      if (!isTauriDesktop() && isAudioOnly) {
        setLastError('Local/cloud audio transcription requires the AtelierOS desktop runtime. Switch STT to Browser Speech or type your message.');
        setVoiceState('error');
        return;
      }

      setVoiceState(isAudioOnly ? 'transcribing' : 'thinking');
      setLastError(null);
      if (transcript) setLastTranscript(transcript);

      try {
        const res = await sendCeoVoiceTurn({
          workspaceRoot: cfg.workspaceRoot ?? '.',
          transcriptText: transcript || undefined,
          audioBase64: payload.audioBase64,
          audioMimeType: payload.audioMimeType ?? 'audio/webm',
          languageHint,
          sttMode: sttCfg.sttMode,
          sttProviderId: sttCfg.sttProviderId,
          sttModel: sttCfg.sttModel,
          ceoProviderId: cfg.providerId ?? null,
          ceoModel: cfg.model ?? null,
          ttsMode: ttsCfg.ttsMode,
          ttsProviderId: ttsCfg.ttsProviderId,
          ttsModel: ttsCfg.ttsModel,
          ttsVoice: ttsCfg.ttsVoice,
          persistTranscript: Boolean(cfg.persistTranscript),
          transcribeOnly: Boolean(isAudioOnly && !payload.forceDispatch && prefs.confirmSpokenTranscript),
        });
        if (cancelledRef.current) {
          setVoiceState('interrupted');
          return;
        }
        setLastTurnInfo(res);
        setLastTranscript(res.transcript);
        if (res.awaitingConfirmation) {
          setPendingTranscript(res.transcript);
          setVoiceState('idle');
          return;
        }

        setPendingTranscript(null);
        setLastReply(res.reply);
        if (res.ceo?.resolvedProject?.canonicalPath) {
          optsRef.current.onProjectResolved?.(res.ceo.resolvedProject);
        }
        if (res.ceo?.delegated) {
          optsRef.current.onDelegationComplete?.();
        }
        if (res.reply && ttsCfg.ttsMode !== 'disabled') {
          if (res.tts?.audioBase64 && res.tts.mimeType) {
            await playAudioBase64(res.tts.audioBase64, res.tts.mimeType, res.reply, res.ceo?.ceoAgentId);
          } else if (ttsCfg.ttsMode === 'browser_speech' || res.tts?.fallbackBrowserTts) {
            setVoiceState('speaking');
            optsRef.current.onSpeakFallback?.(res.reply, res.ceo?.ceoAgentId);
            setVoiceState('idle');
          } else {
            if (res.tts?.error) setLastError(res.tts.error);
            setVoiceState('idle');
          }
        } else {
          setVoiceState('idle');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setLastError(msg);
        setVoiceState('error');
        optsRef.current.onNotify?.(`Voice error: ${msg}`);
      }
    },
    [languageHint, playAudioBase64],
  );

  const stopListening = useCallback(() => {
    const rec = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
        // onstop handler releases tracks and triggers executeCeoVoiceTurn
        return;
      } catch {
        // fallback cleanup below
      }
    }
    releaseHardwareMic();
    const captured = recognitionTranscriptRef.current.trim();
    recognitionTranscriptRef.current = '';
    if (captured && !cancelledRef.current) {
      void executeCeoVoiceTurn({ transcriptText: captured });
    } else {
      setVoiceState('idle');
    }
  }, [executeCeoVoiceTurn, releaseHardwareMic]);

  const cancelTurn = useCallback(() => {
    cancelledRef.current = true;
    releaseHardwareMic();
    stopPlayback();
    setVoiceState('interrupted');
  }, [releaseHardwareMic, stopPlayback]);

  const startListening = useCallback(async () => {
    stopPlayback();
    cancelledRef.current = false;
    recognitionTranscriptRef.current = '';
    recordedChunksRef.current = [];
    setLastError(null);

    const prefs = voicePrefsRef.current;
    if (prefs.sttMode === 'text_only') {
      setVoiceState('idle');
      optsRef.current.onNotify?.('STT is set to Text Only. Type your command in the Voice box or change STT mode.');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setLastError('Microphone API unavailable in this environment. Use text input below.');
      setVoiceState('error');
      return;
    }

    setVoiceState('requesting_microphone');
    try {
      await armVoiceMicrophone(true);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (cancelledRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        void armVoiceMicrophone(false);
        return;
      }
      streamRef.current = stream;

      stream.getTracks().forEach((track) => {
        track.onended = () => {
          if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            setLastError('Microphone was disconnected during recording.');
            releaseHardwareMic();
            setVoiceState('error');
          }
        };
      });

      const w = window as WindowWithSpeech;
      const AudioCtx = window.AudioContext ?? w.webkitAudioContext;
      if (AudioCtx) {
        audioContextRef.current = new AudioCtx();
        const source = audioContextRef.current.createMediaStreamSource(stream);
        analyserRef.current = audioContextRef.current.createAnalyser();
        analyserRef.current.fftSize = 256;
        dataArrayRef.current = new Uint8Array(analyserRef.current.frequencyBinCount);
        source.connect(analyserRef.current);
      }

      if (typeof MediaRecorder !== 'undefined' && prefs.sttMode !== 'browser_speech') {
        const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) recordedChunksRef.current.push(ev.data);
        };
        recorder.onstop = () => {
          const chunks = recordedChunksRef.current.splice(0);
          const recognized = recognitionTranscriptRef.current.trim();
          recognitionTranscriptRef.current = '';
          releaseHardwareMic();
          if (cancelledRef.current) {
            setVoiceState('interrupted');
            return;
          }
          const currentPrefs = voicePrefsRef.current;
          if (recognized) {
            if (currentPrefs.confirmSpokenTranscript) {
              setPendingTranscript(recognized);
              setLastTranscript(recognized);
              setVoiceState('idle');
            } else {
              void executeCeoVoiceTurn({ transcriptText: recognized });
            }
            return;
          }
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          if (blob.size < 24) {
            setLastError('Audio recording was too short or empty. Hold Speak slightly longer or type below.');
            setVoiceState('error');
            return;
          }
          const cfg = optsRef.current.getCeoProviderConfig?.() ?? {};
          const sttCfg = resolveEffectiveSttConfig(currentPrefs, cfg.sttProviderId ?? null);
          if (sttCfg.sttMode === 'cloud_openai' && !sttCfg.sttProviderId) {
            setLastError('Cloud OpenAI STT selected without an OpenAI key. Configure OpenAI or switch to Local Whisper.');
            setVoiceState('error');
            return;
          }
          void blobToBase64(blob).then((b64) =>
            executeCeoVoiceTurn({ audioBase64: b64, audioMimeType: recorder.mimeType || 'audio/webm' }),
          );
        };
        recorder.start(250);
      }

      const SpeechRecognition = w.SpeechRecognition ?? w.webkitSpeechRecognition;
      if (prefs.sttMode === 'browser_speech') {
        if (!SpeechRecognition) {
          releaseHardwareMic();
          setLastError('Browser WebSpeech is unavailable in WebView2. Switch STT to Local Offline Whisper (Desktop) or use text input.');
          setVoiceState('error');
          return;
        }
        const recognition = new SpeechRecognition();
        recognitionRef.current = recognition;
        recognition.continuous = false;
        recognition.interimResults = false;
        recognition.lang = languageHint === 'hi' ? 'hi-IN' : languageHint === 'en' ? 'en-US' : 'en-IN';
        recognition.onresult = (ev) => {
          const txt = ev.results?.[0]?.[0]?.transcript ?? '';
          if (txt.trim()) recognitionTranscriptRef.current = txt.trim();
        };
        recognition.onerror = (ev) => {
          const errCode = ev?.error || 'unknown';
          releaseHardwareMic();
          if (errCode === 'no-speech' || errCode === 'aborted') {
            setVoiceState('idle');
            optsRef.current.onNotify?.('No speech captured. Click Speak again or type your command.');
            return;
          }
          setLastError(
            errCode === 'not-allowed' || errCode === 'audio-capture'
              ? 'Microphone access denied or capture device missing.'
              : `WebSpeech unavailable (${errCode}) in this WebView. Switch STT to Local Whisper or use text input.`,
          );
          setVoiceState('error');
        };
        recognition.onend = () => {
          const captured = recognitionTranscriptRef.current.trim();
          recognitionTranscriptRef.current = '';
          releaseHardwareMic();
          if (cancelledRef.current) {
            setVoiceState('interrupted');
            return;
          }
          if (captured) {
            if (voicePrefsRef.current.confirmSpokenTranscript) {
              setPendingTranscript(captured);
              setLastTranscript(captured);
              setVoiceState('idle');
            } else {
              void executeCeoVoiceTurn({ transcriptText: captured });
            }
          } else {
            setVoiceState((prev) => (prev === 'listening' ? 'idle' : prev));
          }
        };
        recognition.start();
      }
      setVoiceState('listening');
    } catch (err) {
      releaseHardwareMic();
      const msg = err instanceof Error ? err.message : 'Microphone permission denied';
      setLastError(msg);
      setVoiceState('error');
    }
  }, [executeCeoVoiceTurn, languageHint, releaseHardwareMic, stopPlayback]);

  const confirmPendingTranscript = useCallback(
    async (editedText?: string) => {
      const textToSend = (editedText ?? pendingTranscript ?? '').trim();
      if (!textToSend) return;
      setPendingTranscript(null);
      await executeCeoVoiceTurn({ transcriptText: textToSend, forceDispatch: true });
    },
    [executeCeoVoiceTurn, pendingTranscript],
  );

  const discardPendingTranscript = useCallback(() => {
    setPendingTranscript(null);
  }, []);

  const submitTextFallback = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      cancelledRef.current = false;
      await executeCeoVoiceTurn({ transcriptText: clean });
    },
    [executeCeoVoiceTurn],
  );

  const retryLastTurn = useCallback(async () => {
    const last = lastSubmissionRef.current;
    if (!last) return;
    cancelledRef.current = false;
    await executeCeoVoiceTurn({
      transcriptText: last.transcript,
      audioBase64: last.audioB64,
      audioMimeType: last.mime,
    });
  }, [executeCeoVoiceTurn]);

  const getAudioData = useCallback(() => {
    if (analyserRef.current && dataArrayRef.current) {
      analyserRef.current.getByteFrequencyData(dataArrayRef.current);
      return dataArrayRef.current;
    }
    return null;
  }, []);

  return {
    isListening: voiceState === 'listening' || voiceState === 'requesting_microphone',
    voiceState,
    voicePrefs,
    updateVoicePrefs,
    languageHint,
    setLanguageHint,
    lastTranscript,
    pendingTranscript,
    setPendingTranscript,
    confirmPendingTranscript,
    discardPendingTranscript,
    lastReply,
    lastError,
    dismissVoiceError,
    lastTurnInfo,
    startListening,
    stopListening,
    cancelTurn,
    stopPlayback,
    submitTextFallback,
    retryLastTurn,
    playAudioBase64,
    getAudioData,
  };
};
