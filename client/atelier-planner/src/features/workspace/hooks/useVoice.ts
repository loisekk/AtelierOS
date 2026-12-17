import { useRef, useState, useCallback, useEffect } from 'react';
import {
  armVoiceMicrophone,
  sendCeoVoiceTurn,
  type VoiceTurnResponse,
} from '../../../platform/orchestration';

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

  const [voiceState, setVoiceState] = useState<CeoVoiceState>('idle');
  const [languageHint, setLanguageHint] = useState<VoiceLanguageHint>('hi-en');
  const [lastTranscript, setLastTranscript] = useState('');
  const [lastReply, setLastReply] = useState('');
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastTurnInfo, setLastTurnInfo] = useState<VoiceTurnResponse | null>(null);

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

  const executeCeoVoiceTurn = useCallback(
    async (payload: { transcriptText?: string; audioBase64?: string; audioMimeType?: string }) => {
      if (cancelledRef.current) return;
      const transcript = (payload.transcriptText ?? '').trim();
      lastSubmissionRef.current = {
        transcript: transcript || undefined,
        audioB64: payload.audioBase64,
        mime: payload.audioMimeType,
      };

      if (transcript && optsRef.current.onQuickCommand?.(transcript)) {
        setLastTranscript(transcript);
        setVoiceState('idle');
        return;
      }

      setVoiceState(payload.audioBase64 && !transcript ? 'transcribing' : 'thinking');
      setLastError(null);
      if (transcript) setLastTranscript(transcript);

      const cfg = optsRef.current.getCeoProviderConfig?.() ?? {};
      try {
        const res = await sendCeoVoiceTurn({
          workspaceRoot: cfg.workspaceRoot ?? '.',
          transcriptText: transcript || undefined,
          audioBase64: payload.audioBase64,
          audioMimeType: payload.audioMimeType ?? 'audio/webm',
          languageHint,
          sttProviderId: cfg.sttProviderId ?? cfg.providerId ?? null,
          ceoProviderId: cfg.providerId ?? null,
          ceoModel: cfg.model ?? null,
          ttsProviderId: cfg.ttsProviderId ?? null,
          persistTranscript: Boolean(cfg.persistTranscript),
        });
        if (cancelledRef.current) {
          setVoiceState('interrupted');
          return;
        }
        setLastTurnInfo(res);
        setLastTranscript(res.transcript);
        setLastReply(res.reply);
        if (res.ceo?.delegated) {
          optsRef.current.onDelegationComplete?.();
        }
        if (res.reply) {
          setVoiceState('speaking');
          if (res.tts?.audioBase64 && res.tts.mimeType) {
            const audio = new Audio(`data:${res.tts.mimeType};base64,${res.tts.audioBase64}`);
            playbackAudioRef.current = audio;
            audio.onended = () => setVoiceState('idle');
            audio.onerror = () => {
              optsRef.current.onSpeakFallback?.(res.reply, res.ceo.ceoAgentId);
              setVoiceState('idle');
            };
            await audio.play().catch(() => {
              optsRef.current.onSpeakFallback?.(res.reply, res.ceo.ceoAgentId);
              setVoiceState('idle');
            });
          } else {
            optsRef.current.onSpeakFallback?.(res.reply, res.ceo?.ceoAgentId);
            setVoiceState('idle');
          }
        } else {
          setVoiceState('idle');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setLastError(msg);
        setVoiceState('error');
        optsRef.current.onNotify?.(`CEO Voice error: ${msg}`);
      }
    },
    [languageHint],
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

    if (!navigator.mediaDevices?.getUserMedia) {
      setLastError('Microphone API unavailable in this environment.');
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

      if (typeof MediaRecorder !== 'undefined') {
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
          const cfg = optsRef.current.getCeoProviderConfig?.() ?? {};
          const hasRemoteStt = Boolean(cfg.sttProviderId);
          if (recognized) {
            void executeCeoVoiceTurn({ transcriptText: recognized });
          } else if (chunks.length > 0 && hasRemoteStt) {
            const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
            void blobToBase64(blob).then((b64) =>
              executeCeoVoiceTurn({ audioBase64: b64, audioMimeType: recorder.mimeType || 'audio/webm' }),
            );
          } else if (chunks.length > 0) {
            setLastError(
              'Speech recognition did not detect words and no remote STT provider is configured. Type your message below or configure OpenAI STT.',
            );
            setVoiceState('error');
          } else {
            setVoiceState('idle');
          }
        };
        recorder.start(250);
      }

      const SpeechRecognition = w.SpeechRecognition ?? w.webkitSpeechRecognition;
      if (SpeechRecognition) {
        const recognition = new SpeechRecognition();
        recognitionRef.current = recognition;
        recognition.continuous = false;
        recognition.interimResults = false;
        recognition.lang = languageHint === 'hi' ? 'hi-IN' : languageHint === 'en' ? 'en-US' : 'en-IN';
        recognition.onresult = (ev) => {
          const txt = ev.results?.[0]?.[0]?.transcript ?? '';
          if (txt.trim()) recognitionTranscriptRef.current = txt.trim();
        };
        recognition.onerror = () => {
          // Allow MediaRecorder fallback to handle remote STT if available
        };
        recognition.onend = () => {
          stopListening();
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
  }, [executeCeoVoiceTurn, languageHint, releaseHardwareMic, stopListening, stopPlayback]);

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
    languageHint,
    setLanguageHint,
    lastTranscript,
    lastReply,
    lastError,
    lastTurnInfo,
    startListening,
    stopListening,
    cancelTurn,
    stopPlayback,
    submitTextFallback,
    retryLastTurn,
    getAudioData,
  };
};
