import assert from 'node:assert/strict';
import {
  createDefaultVoicePreferences,
  ELEVENLABS_TIER_DISCLOSURE,
  FISH_AUDIO_TIER_DISCLOSURE,
  formatVoiceBytes,
  resolveEffectiveSttConfig,
  resolveEffectiveTtsConfig,
  sanitizeVoicePreferencesForStorage,
} from '../src/features/workspace/voice/voicePreferences';

// 1. Browser Preview vs Native Desktop defaults stay truthful
const desktopDefaults = createDefaultVoicePreferences(true);
assert.equal(desktopDefaults.sttMode, 'local_whisper');
assert.equal(desktopDefaults.ttsMode, 'disabled');
assert.equal(desktopDefaults.confirmSpokenTranscript, true);

const browserDefaults = createDefaultVoicePreferences(false);
assert.equal(browserDefaults.sttMode, 'browser_speech');
assert.equal(browserDefaults.ttsMode, 'disabled');

// 2. STT and TTS capabilities stay independent (STT never forces TTS or cloud credentials)
const localSttPrefs = sanitizeVoicePreferencesForStorage(
  {
    sttMode: 'local_whisper',
    sttModel: 'whisper-small',
    ttsMode: 'fish_audio',
    ttsVoice: 'voice-ref-123',
    // Simulate unsafe accidental credential fields passed into settings payload
    apiKey: 'sk-should-never-persist',
    token: 'secret-token',
  },
  true,
);

const serialized = JSON.stringify(localSttPrefs);
assert.ok(!serialized.includes('sk-should-never-persist'), 'Secret apiKey leaked into settings payload');
assert.ok(!serialized.includes('secret-token'), 'Token leaked into settings payload');

const sttCfg = resolveEffectiveSttConfig(localSttPrefs, 'prov-openai-1');
assert.equal(sttCfg.sttMode, 'local_whisper');
assert.equal(sttCfg.sttProviderId, null, 'Local whisper must not route through cloud OpenAI provider');
assert.equal(sttCfg.sttModel, 'whisper-small');

const ttsCfg = resolveEffectiveTtsConfig(localSttPrefs, 'prov-openai-1');
assert.equal(ttsCfg.ttsMode, 'fish_audio');
assert.equal(ttsCfg.ttsProviderId, 'fish_audio');
assert.equal(ttsCfg.ttsVoice, 'voice-ref-123');

// 3. Disabled TTS suppresses cloud/browser playback cleanly
const quietPrefs = sanitizeVoicePreferencesForStorage({ sttMode: 'local_whisper', ttsMode: 'disabled' }, true);
const quietTts = resolveEffectiveTtsConfig(quietPrefs, 'prov-openai-1');
assert.equal(quietTts.ttsMode, 'disabled');
assert.equal(quietTts.ttsProviderId, null);

// 4. Honest provider tier disclosures & human-readable byte formatting
assert.match(FISH_AUDIO_TIER_DISCLOSURE, /s3-pro-free/i);
assert.match(ELEVENLABS_TIER_DISCLOSURE, /Voice Library/i);
assert.equal(formatVoiceBytes(147_882_941), '141.0 MB');

console.log('PHASE10_VOICE_P10_05_CONTRACTS_OK');
