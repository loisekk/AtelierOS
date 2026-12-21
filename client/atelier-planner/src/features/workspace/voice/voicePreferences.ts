import type { VoiceLanguageHint } from '../hooks/useVoice';

export type SttMode = 'local_whisper' | 'cloud_openai' | 'browser_speech' | 'text_only';
export type TtsMode = 'disabled' | 'browser_speech' | 'fish_audio' | 'elevenlabs' | 'cloud_openai';

export interface VoicePreferences {
  sttMode: SttMode;
  sttModel: string;
  ttsMode: TtsMode;
  ttsProvider: string;
  ttsModel: string;
  ttsVoice: string;
  languageHint: VoiceLanguageHint;
  confirmSpokenTranscript: boolean;
}

export const VOICE_PREFS_SETTING_KEY = 'atelier.voicePrefs.v1';

export const FISH_AUDIO_TIER_DISCLOSURE =
  'Fish Audio Developer API is billed separately from Creator plans. s3-pro-free is free to call with no latency or uptime SLA.';

export const ELEVENLABS_TIER_DISCLOSURE =
  'ElevenLabs Free API tier offers limited character quota and excludes Voice Library community voices.';

export const DEFAULT_VOICE_PREFERENCES: VoicePreferences = {
  sttMode: 'browser_speech',
  sttModel: 'whisper-base',
  ttsMode: 'disabled',
  ttsProvider: '',
  ttsModel: '',
  ttsVoice: '',
  languageHint: 'hi-en',
  confirmSpokenTranscript: true,
};

export function createDefaultVoicePreferences(isDesktop: boolean): VoicePreferences {
  return {
    ...DEFAULT_VOICE_PREFERENCES,
    sttMode: isDesktop ? 'local_whisper' : 'browser_speech',
    ttsMode: 'disabled',
  };
}

/** Strips any credential-like keys so settings persistence can never store API secrets. */
export function sanitizeVoicePreferencesForStorage(
  input: Partial<VoicePreferences> & Record<string, unknown>,
  fallbackDesktop = false,
): VoicePreferences {
  const base = createDefaultVoicePreferences(fallbackDesktop);
  const sttMode: SttMode =
    input.sttMode === 'local_whisper' ||
    input.sttMode === 'cloud_openai' ||
    input.sttMode === 'browser_speech' ||
    input.sttMode === 'text_only'
      ? input.sttMode
      : base.sttMode;

  const ttsMode: TtsMode =
    input.ttsMode === 'disabled' ||
    input.ttsMode === 'browser_speech' ||
    input.ttsMode === 'fish_audio' ||
    input.ttsMode === 'elevenlabs' ||
    input.ttsMode === 'cloud_openai'
      ? input.ttsMode
      : base.ttsMode;

  const languageHint: VoiceLanguageHint =
    input.languageHint === 'en' || input.languageHint === 'hi' || input.languageHint === 'hi-en'
      ? input.languageHint
      : base.languageHint;

  return {
    sttMode,
    sttModel: typeof input.sttModel === 'string' && input.sttModel.trim() ? input.sttModel.trim() : base.sttModel,
    ttsMode,
    ttsProvider: typeof input.ttsProvider === 'string' ? input.ttsProvider.trim() : '',
    ttsModel: typeof input.ttsModel === 'string' ? input.ttsModel.trim() : '',
    ttsVoice: typeof input.ttsVoice === 'string' ? input.ttsVoice.trim() : '',
    languageHint,
    confirmSpokenTranscript:
      typeof input.confirmSpokenTranscript === 'boolean'
        ? input.confirmSpokenTranscript
        : base.confirmSpokenTranscript,
  };
}

export function loadVoicePreferencesFromStorage(isDesktop: boolean): VoicePreferences {
  if (typeof window === 'undefined') return createDefaultVoicePreferences(isDesktop);
  try {
    const raw = window.localStorage.getItem(VOICE_PREFS_SETTING_KEY);
    if (!raw) return createDefaultVoicePreferences(isDesktop);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return sanitizeVoicePreferencesForStorage(parsed, isDesktop);
  } catch {
    return createDefaultVoicePreferences(isDesktop);
  }
}

export function saveVoicePreferencesToStorage(
  prefs: Partial<VoicePreferences> & Record<string, unknown>,
  fallbackDesktop = false,
): VoicePreferences {
  const safe = sanitizeVoicePreferencesForStorage(
    prefs,
    fallbackDesktop || prefs.sttMode === 'local_whisper',
  );
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(VOICE_PREFS_SETTING_KEY, JSON.stringify(safe));
    } catch {
      // Ignore storage quota issues in preview/restricted environments
    }
  }
  return safe;
}

export function resolveEffectiveSttConfig(
  prefs: VoicePreferences,
  openAiSttProviderId: string | null,
): { sttMode: SttMode; sttProviderId: string | null; sttModel: string | null } {
  if (prefs.sttMode === 'cloud_openai') {
    return {
      sttMode: 'cloud_openai',
      sttProviderId: openAiSttProviderId,
      sttModel: 'whisper-1',
    };
  }
  if (prefs.sttMode === 'local_whisper') {
    return {
      sttMode: 'local_whisper',
      sttProviderId: null,
      sttModel: prefs.sttModel || 'whisper-base',
    };
  }
  return {
    sttMode: prefs.sttMode,
    sttProviderId: null,
    sttModel: null,
  };
}

export function resolveEffectiveTtsConfig(
  prefs: VoicePreferences,
  openAiTtsProviderId: string | null,
): { ttsMode: TtsMode; ttsProviderId: string | null; ttsModel: string | null; ttsVoice: string | null } {
  if (prefs.ttsMode === 'disabled') {
    return { ttsMode: 'disabled', ttsProviderId: null, ttsModel: null, ttsVoice: null };
  }
  if (prefs.ttsMode === 'fish_audio') {
    return {
      ttsMode: 'fish_audio',
      ttsProviderId: 'fish_audio',
      ttsModel: prefs.ttsModel || null,
      ttsVoice: prefs.ttsVoice || null,
    };
  }
  if (prefs.ttsMode === 'elevenlabs') {
    return {
      ttsMode: 'elevenlabs',
      ttsProviderId: 'elevenlabs',
      ttsModel: prefs.ttsModel || null,
      ttsVoice: prefs.ttsVoice || null,
    };
  }
  if (prefs.ttsMode === 'cloud_openai') {
    return {
      ttsMode: 'cloud_openai',
      ttsProviderId: openAiTtsProviderId,
      ttsModel: prefs.ttsModel || null,
      ttsVoice: prefs.ttsVoice || null,
    };
  }
  return {
    ttsMode: 'browser_speech',
    ttsProviderId: null,
    ttsModel: null,
    ttsVoice: prefs.ttsVoice || null,
  };
}

export function formatVoiceBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}
