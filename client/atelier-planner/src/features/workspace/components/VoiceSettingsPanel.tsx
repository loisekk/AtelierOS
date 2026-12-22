import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { isTauriDesktop } from '../../../platform/desktopBridge';
import {
  deleteVoiceTtsSecret,
  getVoiceTtsSecretStatus,
  listVoiceModels,
  listVoiceTtsVoices,
  manageVoiceModel,
  setVoiceTtsSecret,
  testVoiceTts,
  type TtsAccountVoice,
  type VaultSecretStatus,
  type VoiceModelEntry,
} from '../../../platform/orchestration';
import {
  ELEVENLABS_TIER_DISCLOSURE,
  FISH_AUDIO_TIER_DISCLOSURE,
  formatVoiceBytes,
  type SttMode,
  type TtsMode,
  type VoicePreferences,
} from '../voice/voicePreferences';
import type { VoiceLanguageHint } from '../hooks/useVoice';

interface VoiceSettingsPanelProps {
  prefs: VoicePreferences;
  onUpdatePrefs: (patch: Partial<VoicePreferences>) => void;
  openAiProviderAvailable?: boolean;
  onPlayPreviewAudio?: (audioBase64: string, mimeType: string, fallbackText?: string) => Promise<void> | void;
  onNotify?: (msg: string) => void;
  compact?: boolean;
}

export const VoiceSettingsPanel: React.FC<VoiceSettingsPanelProps> = ({
  prefs,
  onUpdatePrefs,
  openAiProviderAvailable = false,
  onPlayPreviewAudio,
  onNotify,
  compact = false,
}) => {
  const desktop = isTauriDesktop();
  const [models, setModels] = useState<VoiceModelEntry[]>([]);
  const [modelsDir, setModelsDir] = useState<string>('');
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [busyModelId, setBusyModelId] = useState<string | null>(null);

  const [fishSecretStatus, setFishSecretStatus] = useState<VaultSecretStatus | null>(null);
  const [elevenSecretStatus, setElevenSecretStatus] = useState<VaultSecretStatus | null>(null);
  const [vaultKeyDraft, setVaultKeyDraft] = useState('');
  const [savingSecret, setSavingSecret] = useState(false);

  const [accountVoices, setAccountVoices] = useState<TtsAccountVoice[]>([]);
  const [tierNote, setTierNote] = useState<string | null>(null);
  const [voicesLoading, setVoicesLoading] = useState(false);
  const [voicesError, setVoicesError] = useState<string | null>(null);
  const [testingTts, setTestingTts] = useState(false);
  const [showModelsManager, setShowModelsManager] = useState(!compact);

  const refreshModels = useCallback(async (quiet = false) => {
    if (!desktop) return;
    if (!quiet) setModelsLoading(true);
    setModelsError(null);
    try {
      const res = await listVoiceModels();
      setModels(Array.isArray(res?.models) ? res.models : []);
      setModelsDir(res?.modelsDir ?? '');
    } catch (err) {
      if (!quiet) setModelsError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!quiet) setModelsLoading(false);
    }
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void Promise.all([
      getVoiceTtsSecretStatus('fish_audio').catch(() => null),
      getVoiceTtsSecretStatus('elevenlabs').catch(() => null),
    ]).then(([fish, eleven]) => {
      if (cancelled) return;
      setFishSecretStatus(fish);
      setElevenSecretStatus(eleven);
    });
    return () => {
      cancelled = true;
    };
  }, [desktop]);

  useEffect(() => {
    if (!desktop || !showModelsManager) return;
    let cancelled = false;
    void listVoiceModels()
      .then((res) => {
        if (cancelled) return;
        setModels(Array.isArray(res?.models) ? res.models : []);
        setModelsDir(res?.modelsDir ?? '');
        setModelsError(null);
      })
      .catch((err) => {
        if (!cancelled) setModelsError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [desktop, showModelsManager]);

  // Poll only while a download is actively running
  const hasDownloading = useMemo(
    () => models.some((m) => m.downloadState === 'downloading'),
    [models],
  );
  useEffect(() => {
    if (!desktop || !hasDownloading) return;
    const timer = window.setInterval(() => {
      void refreshModels(true);
    }, 1200);
    return () => window.clearInterval(timer);
  }, [desktop, hasDownloading, refreshModels]);

  const activeCloudTtsProvider =
    prefs.ttsMode === 'fish_audio' || prefs.ttsMode === 'elevenlabs' ? prefs.ttsMode : null;
  const activeSecretStatus =
    activeCloudTtsProvider === 'fish_audio'
      ? fishSecretStatus
      : activeCloudTtsProvider === 'elevenlabs'
        ? elevenSecretStatus
        : null;

  const sttModels = useMemo(
    () => models.filter((m) => m.purpose === 'stt' && m.runtimeSupported),
    [models],
  );

  const handleSaveVaultKey = async () => {
    if (!activeCloudTtsProvider || !vaultKeyDraft.trim()) return;
    setSavingSecret(true);
    setVoicesError(null);
    try {
      const status = await setVoiceTtsSecret(activeCloudTtsProvider, vaultKeyDraft.trim());
      setVaultKeyDraft('');
      if (activeCloudTtsProvider === 'fish_audio') setFishSecretStatus(status);
      else setElevenSecretStatus(status);
      onNotify?.(`Saved ${activeCloudTtsProvider === 'fish_audio' ? 'Fish Audio' : 'ElevenLabs'} key in OS Credential Vault.`);
    } catch (err) {
      setVoicesError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingSecret(false);
    }
  };

  const handleDeleteVaultKey = async () => {
    if (!activeCloudTtsProvider) return;
    setSavingSecret(true);
    try {
      const status = await deleteVoiceTtsSecret(activeCloudTtsProvider);
      if (activeCloudTtsProvider === 'fish_audio') setFishSecretStatus(status);
      else setElevenSecretStatus(status);
      setAccountVoices([]);
      onNotify?.('Removed TTS API key from OS Credential Vault.');
    } catch (err) {
      setVoicesError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingSecret(false);
    }
  };

  const handleLoadVoices = async () => {
    if (!activeCloudTtsProvider) return;
    setVoicesLoading(true);
    setVoicesError(null);
    try {
      const res = await listVoiceTtsVoices(activeCloudTtsProvider);
      const list = Array.isArray(res?.voices) ? res.voices : [];
      setAccountVoices(list);
      setTierNote(res?.tierNote ?? null);
      if (list.length > 0 && !prefs.ttsVoice) {
        onUpdatePrefs({ ttsVoice: list[0].id });
      }
      onNotify?.(`Loaded ${list.length} voice(s) from your ${activeCloudTtsProvider} account.`);
    } catch (err) {
      setVoicesError(err instanceof Error ? err.message : String(err));
    } finally {
      setVoicesLoading(false);
    }
  };

  const handleTestVoice = async () => {
    setTestingTts(true);
    setVoicesError(null);
    try {
      if (prefs.ttsMode === 'disabled') {
        onNotify?.('TTS is disabled. Select Browser Speech, Fish Audio, or ElevenLabs to preview voice output.');
        return;
      }
      if (prefs.ttsMode === 'browser_speech') {
        await onPlayPreviewAudio?.('', '', 'AtelierOS browser speech synthesis check complete.');
        return;
      }
      const res = await testVoiceTts({
        ttsMode: prefs.ttsMode,
        text: 'AtelierOS speech verification complete. Ready for your next project command.',
        ttsProviderId: prefs.ttsMode === 'fish_audio' || prefs.ttsMode === 'elevenlabs' ? prefs.ttsMode : undefined,
        ttsModel: prefs.ttsModel || undefined,
        ttsVoice: prefs.ttsVoice || undefined,
      });
      if (res.audioBase64 && res.mimeType) {
        await onPlayPreviewAudio?.(res.audioBase64, res.mimeType);
      } else if (res.error) {
        setVoicesError(res.error);
      } else if (res.fallbackBrowserTts) {
        await onPlayPreviewAudio?.('', '', 'AtelierOS fallback voice preview.');
      }
    } catch (err) {
      setVoicesError(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingTts(false);
    }
  };

  const handleModelAction = async (
    modelId: string,
    action: 'download' | 'cancel' | 'load' | 'unload' | 'delete',
  ) => {
    setBusyModelId(modelId);
    setModelsError(null);
    try {
      await manageVoiceModel(modelId, action);
      await refreshModels(true);
      onNotify?.(
        action === 'download'
          ? `Started background download for ${modelId}.`
          : action === 'load'
            ? `Loaded ${modelId} into memory.`
            : action === 'unload'
              ? `Unloaded ${modelId} from memory.`
              : action === 'delete'
                ? `Deleted local weights for ${modelId}.`
                : `Cancelled download for ${modelId}.`,
      );
    } catch (err) {
      setModelsError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyModelId(null);
    }
  };

  return (
    <div
      data-testid="voice-settings-panel"
      className={compact ? 'space-y-2.5 text-[11px]' : 'p-4 rounded-lg border space-y-3 text-xs'}
      style={compact ? undefined : { borderColor: 'var(--line-soft)', background: 'var(--surface-2)' }}
    >
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold" style={{ color: 'var(--charcoal)' }}>
              Voice Pipeline — Independent STT, Cloud TTS &amp; Optional Local Models
            </h2>
            <p className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
              Speech-to-Text and Text-to-Speech are configured separately. Voice weights stay outside the installer and are never loaded when idle.
            </p>
          </div>
          <span
            className="text-[10px] font-mono px-2 py-0.5 rounded border"
            style={{ borderColor: 'var(--line-soft)', color: desktop ? '#86efac' : '#fde68a' }}
          >
            {desktop ? 'Native Audio & Vault Ready' : 'Browser Preview (Limited Local STT)'}
          </span>
        </div>
      )}

      {/* STT Configuration */}
      <div className="rounded-lg border p-2.5 space-y-2" style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.2)' }}>
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-[11px]" style={{ color: 'var(--charcoal)' }}>
            Speech-to-Text (STT) Input
          </span>
          <span className="text-[9.5px] font-mono" style={{ color: 'var(--charcoal-3)' }}>
            {prefs.sttMode === 'local_whisper' ? 'Offline' : prefs.sttMode === 'text_only' ? 'Text Only' : prefs.sttMode === 'cloud_openai' ? 'Cloud' : 'WebView'}
          </span>
        </div>

        <div className={`grid ${compact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-3'} gap-2`}>
          <div>
            <label htmlFor={`voice-stt-mode-${compact ? 'c' : 'f'}`} className="block text-[9.5px] font-mono mb-0.5" style={{ color: 'var(--charcoal-3)' }}>
              STT Engine
            </label>
            <select
              id={`voice-stt-mode-${compact ? 'c' : 'f'}`}
              data-testid="voice-stt-mode-select"
              value={prefs.sttMode}
              onChange={(e) => onUpdatePrefs({ sttMode: e.target.value as SttMode })}
              className="atelier-control w-full text-[11px]"
            >
              <option value="local_whisper" disabled={!desktop}>
                Local Offline Whisper {desktop ? '(CPU · MIT)' : '(Desktop Only)'}
              </option>
              <option value="cloud_openai">
                Cloud OpenAI Whisper {openAiProviderAvailable ? '(Key Ready)' : '(Needs OpenAI Key)'}
              </option>
              <option value="browser_speech">Browser WebSpeech (Limited in WebView2)</option>
              <option value="text_only">Text Input Only (Disable Mic)</option>
            </select>
          </div>

          <div>
            <label htmlFor={`voice-lang-hint-${compact ? 'c' : 'f'}`} className="block text-[9.5px] font-mono mb-0.5" style={{ color: 'var(--charcoal-3)' }}>
              Recognition Language
            </label>
            <select
              id={`voice-lang-hint-${compact ? 'c' : 'f'}`}
              data-testid="voice-language-select"
              value={prefs.languageHint}
              onChange={(e) => onUpdatePrefs({ languageHint: e.target.value as VoiceLanguageHint })}
              className="atelier-control w-full text-[11px]"
            >
              <option value="hi-en">Hinglish / Auto (EN + HI)</option>
              <option value="en">English (en)</option>
              <option value="hi">Hindi (hi)</option>
            </select>
          </div>

          {prefs.sttMode === 'local_whisper' && (
            <div>
              <label htmlFor={`voice-stt-model-${compact ? 'c' : 'f'}`} className="block text-[9.5px] font-mono mb-0.5" style={{ color: 'var(--charcoal-3)' }}>
                Local Whisper Weight
              </label>
              <select
                id={`voice-stt-model-${compact ? 'c' : 'f'}`}
                data-testid="voice-stt-model-select"
                value={prefs.sttModel}
                onChange={(e) => onUpdatePrefs({ sttModel: e.target.value })}
                className="atelier-control w-full text-[11px]"
              >
                {(sttModels.length > 0
                  ? sttModels
                  : [
                      { id: 'whisper-base', name: 'Whisper Base Multilingual', installed: false },
                      { id: 'whisper-small', name: 'Whisper Small Multilingual', installed: false },
                    ]
                ).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} {m.installed ? '(Installed)' : '(Download in Manager)'}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <label className="flex items-center gap-2 text-[10.5px] cursor-pointer" style={{ color: 'var(--charcoal-2)' }}>
          <input
            type="checkbox"
            data-testid="voice-confirm-transcript-toggle"
            aria-label="Review and edit recognized speech before sending consequential commands"
            checked={prefs.confirmSpokenTranscript}
            onChange={(e) => onUpdatePrefs({ confirmSpokenTranscript: e.target.checked })}
          />
          Review &amp; edit recognized speech before sending consequential commands
        </label>
      </div>

      {/* TTS Configuration */}
      <div className="rounded-lg border p-2.5 space-y-2" style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.2)' }}>
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-[11px]" style={{ color: 'var(--charcoal)' }}>
            Text-to-Speech (TTS) Reply Voice
          </span>
          <button
            type="button"
            data-testid="voice-test-tts-btn"
            disabled={testingTts || prefs.ttsMode === 'disabled'}
            onClick={() => void handleTestVoice()}
            className="btn text-[10px] py-0.5 px-2 disabled:opacity-40"
          >
            <i className={`fa-solid ${testingTts ? 'fa-circle-notch fa-spin' : 'fa-volume-high'} text-[9.5px]`} />
            {testingTts ? 'Testing…' : 'Test Voice'}
          </button>
        </div>

        <div className={`grid ${compact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'} gap-2`}>
          <div>
            <label htmlFor={`voice-tts-mode-${compact ? 'c' : 'f'}`} className="block text-[9.5px] font-mono mb-0.5" style={{ color: 'var(--charcoal-3)' }}>
              TTS Provider
            </label>
            <select
              id={`voice-tts-mode-${compact ? 'c' : 'f'}`}
              data-testid="voice-tts-mode-select"
              value={prefs.ttsMode}
              onChange={(e) => {
                const nextMode = e.target.value as TtsMode;
                onUpdatePrefs({ ttsMode: nextMode, ttsProvider: nextMode });
                setAccountVoices([]);
                setTierNote(null);
                setVoicesError(null);
              }}
              className="atelier-control w-full text-[11px]"
            >
              <option value="disabled">Disabled / Quiet Text Only</option>
              <option value="browser_speech">System / Browser Speech Synthesis (Local OS)</option>
              <option value="fish_audio" disabled={!desktop}>
                Fish Audio API {desktop ? '(BYO Vault Key)' : '(Desktop Only)'}
              </option>
              <option value="elevenlabs" disabled={!desktop}>
                ElevenLabs API {desktop ? '(BYO Vault Key)' : '(Desktop Only)'}
              </option>
              <option value="cloud_openai" disabled={!openAiProviderAvailable}>
                OpenAI Cloud TTS {openAiProviderAvailable ? '(Gateway Key)' : '(Needs OpenAI Key)'}
              </option>
            </select>
          </div>

          {activeCloudTtsProvider && (
            <div>
              <label htmlFor={`voice-tts-voice-${compact ? 'c' : 'f'}`} className="block text-[9.5px] font-mono mb-0.5" style={{ color: 'var(--charcoal-3)' }}>
                Selected Voice ({activeCloudTtsProvider === 'fish_audio' ? 'Fish Audio' : 'ElevenLabs'})
              </label>
              <div className="flex gap-1.5">
                {accountVoices.length > 0 ? (
                  <select
                    id={`voice-tts-voice-${compact ? 'c' : 'f'}`}
                    data-testid="voice-tts-voice-select"
                    value={prefs.ttsVoice}
                    onChange={(e) => onUpdatePrefs({ ttsVoice: e.target.value })}
                    className="atelier-control flex-1 min-w-0 text-[11px]"
                  >
                    <option value="">Default / Choose voice…</option>
                    {accountVoices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} {v.category ? `(${v.category})` : ''} {v.restrictedOnFreeApi ? '— Paid API Only' : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={`voice-tts-voice-${compact ? 'c' : 'f'}`}
                    data-testid="voice-tts-voice-input"
                    type="text"
                    value={prefs.ttsVoice}
                    onChange={(e) => onUpdatePrefs({ ttsVoice: e.target.value })}
                    placeholder={activeCloudTtsProvider === 'fish_audio' ? 'Load voices or Voice Reference ID' : 'Load voices or Voice ID'}
                    className="atelier-control flex-1 min-w-0 text-[11px]"
                  />
                )}
                <button
                  type="button"
                  data-testid="voice-load-voices-btn"
                  disabled={voicesLoading || !activeSecretStatus?.hasSecret}
                  onClick={() => void handleLoadVoices()}
                  className="btn text-[10px] py-0.5 px-2 shrink-0 disabled:opacity-40"
                >
                  {voicesLoading ? 'Loading…' : 'Load Voices'}
                </button>
              </div>
            </div>
          )}
        </div>

        {activeCloudTtsProvider && (
          <div className="space-y-1.5 pt-1 border-t" style={{ borderColor: 'var(--line-soft)' }}>
            <div className="text-[10px]" style={{ color: '#fde68a' }}>
              {activeCloudTtsProvider === 'fish_audio' ? FISH_AUDIO_TIER_DISCLOSURE : ELEVENLABS_TIER_DISCLOSURE}
              {tierNote && <span className="block mt-0.5" style={{ color: 'var(--charcoal-3)' }}>{tierNote}</span>}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="password"
                data-testid="voice-tts-vault-key-input"
                value={vaultKeyDraft}
                onChange={(e) => setVaultKeyDraft(e.target.value)}
                placeholder={
                  activeSecretStatus?.hasSecret
                    ? `Vault Key Active (${activeSecretStatus.maskedHint ?? '••••'}) — enter new key to rotate`
                    : `Paste ${activeCloudTtsProvider === 'fish_audio' ? 'Fish Audio' : 'ElevenLabs'} API key (stored in OS Vault)`
                }
                autoComplete="off"
                className="atelier-control flex-1 min-w-[180px] text-[10.5px] font-mono"
              />
              <button
                type="button"
                data-testid="voice-save-tts-key-btn"
                disabled={savingSecret || !vaultKeyDraft.trim()}
                onClick={() => void handleSaveVaultKey()}
                className="btn text-[10px] py-1 px-2 disabled:opacity-40"
              >
                Save to Vault
              </button>
              {activeSecretStatus?.hasSecret && (
                <button
                  type="button"
                  data-testid="voice-delete-tts-key-btn"
                  disabled={savingSecret}
                  onClick={() => void handleDeleteVaultKey()}
                  className="btn text-[10px] py-1 px-2"
                >
                  Remove Key
                </button>
              )}
            </div>
          </div>
        )}

        {voicesError && (
          <div className="rounded p-1.5 text-[10px]" style={{ background: 'rgba(239,68,68,0.14)', color: '#fca5a5' }}>
            {voicesError}
          </div>
        )}
      </div>

      {/* Optional Speech Model Manager */}
      <div className="rounded-lg border p-2.5 space-y-2" style={{ borderColor: 'var(--line-soft)', background: 'rgba(0,0,0,0.2)' }}>
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="font-semibold text-[11px]" style={{ color: 'var(--charcoal)' }}>
              Optional Local Speech Models (Zero Bundle Bloat)
            </div>
            <div className="text-[9.5px]" style={{ color: 'var(--charcoal-3)' }}>
              {modelsDir ? `Dir: ${modelsDir}` : 'Downloaded only on demand outside the Windows installer'}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {showModelsManager && desktop && (
              <button
                type="button"
                data-testid="voice-refresh-models-btn"
                disabled={modelsLoading}
                onClick={() => void refreshModels()}
                className="btn text-[10px] py-0.5 px-2"
              >
                {modelsLoading ? 'Refreshing…' : 'Refresh'}
              </button>
            )}
            <button
              type="button"
              data-testid="voice-toggle-models-manager-btn"
              onClick={() => setShowModelsManager((v) => !v)}
              className="btn text-[10px] py-0.5 px-2"
            >
              {showModelsManager ? 'Hide' : 'Manage Models'}
            </button>
          </div>
        </div>

        {showModelsManager && (
          <div className="space-y-2">
            {!desktop ? (
              <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                Local speech model downloads and SHA/size verification require the native AtelierOS Windows desktop runtime.
              </div>
            ) : modelsError ? (
              <div className="text-[10px]" style={{ color: '#fca5a5' }}>{modelsError}</div>
            ) : models.length === 0 ? (
              <div className="text-[10.5px]" style={{ color: 'var(--charcoal-3)' }}>
                {modelsLoading ? 'Loading local model catalog…' : 'Connect Python engine sidecar to inspect local speech model status.'}
              </div>
            ) : (
              models.map((m) => {
                const pct =
                  m.totalBytes > 0
                    ? Math.min(100, Math.round((m.progressBytes / m.totalBytes) * 100))
                    : 0;
                const busy = busyModelId === m.id;
                return (
                  <div
                    key={m.id}
                    data-testid={`voice-model-row-${m.id}`}
                    className="rounded border p-2 space-y-1"
                    style={{ borderColor: 'var(--line-soft)', background: 'var(--surface)' }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-[11px]" style={{ color: 'var(--charcoal)' }}>
                          {m.name}
                        </span>{' '}
                        <span className="text-[9.5px] font-mono uppercase px-1.5 py-0.5 rounded border" style={{ borderColor: 'var(--line-soft)', color: 'var(--charcoal-3)' }}>
                          {m.purpose} · {m.license} · {formatVoiceBytes(m.downloadBytes)}
                        </span>
                      </div>
                      <span
                        className="text-[9.5px] font-mono"
                        style={{
                          color: m.loaded
                            ? '#86efac'
                            : m.installed
                              ? '#93c5fd'
                              : m.runtimeSupported
                                ? 'var(--charcoal-3)'
                                : '#fdba74',
                        }}
                      >
                        {m.loaded
                          ? 'Loaded in RAM'
                          : m.installed
                            ? 'Installed on Disk'
                            : m.downloadState === 'downloading'
                              ? `Downloading ${pct}%`
                              : m.runtimeSupported
                                ? 'Available to Download'
                                : 'Catalog / Research Only'}
                      </span>
                    </div>

                    <div className="text-[9.5px]" style={{ color: 'var(--charcoal-3)' }}>
                      Languages: {m.languages.join(', ')} · {m.quantization} · {m.hardwareRecommendation}
                    </div>
                    <div className="text-[9.5px]" style={{ color: 'var(--charcoal-2)' }}>
                      {m.statusNote}
                    </div>
                    {m.error && (
                      <div className="text-[9.5px]" style={{ color: '#fca5a5' }}>{m.error}</div>
                    )}

                    {m.downloadState === 'downloading' && (
                      <div className="w-full h-1.5 rounded bg-black/40 overflow-hidden">
                        <div className="h-full transition-all" style={{ width: `${pct}%`, background: 'var(--accent)' }} />
                      </div>
                    )}

                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {!m.installed && m.downloadState !== 'downloading' && (
                        <button
                          type="button"
                          data-testid={`voice-model-download-${m.id}`}
                          disabled={!m.runtimeSupported || busy}
                          onClick={() => void handleModelAction(m.id, 'download')}
                          className="btn text-[10px] py-0.5 px-2 disabled:opacity-40"
                        >
                          Download ({formatVoiceBytes(m.downloadBytes)})
                        </button>
                      )}
                      {m.downloadState === 'downloading' && (
                        <button
                          type="button"
                          data-testid={`voice-model-cancel-${m.id}`}
                          disabled={busy}
                          onClick={() => void handleModelAction(m.id, 'cancel')}
                          className="btn text-[10px] py-0.5 px-2"
                        >
                          Cancel Download
                        </button>
                      )}
                      {m.installed && !m.loaded && m.runtimeSupported && (
                        <button
                          type="button"
                          data-testid={`voice-model-load-${m.id}`}
                          disabled={busy}
                          onClick={() => void handleModelAction(m.id, 'load')}
                          className="btn text-[10px] py-0.5 px-2"
                        >
                          Load
                        </button>
                      )}
                      {m.installed && m.loaded && (
                        <button
                          type="button"
                          data-testid={`voice-model-unload-${m.id}`}
                          disabled={busy}
                          onClick={() => void handleModelAction(m.id, 'unload')}
                          className="btn text-[10px] py-0.5 px-2"
                        >
                          Unload
                        </button>
                      )}
                      {m.installed && (
                        <button
                          type="button"
                          data-testid={`voice-model-delete-${m.id}`}
                          disabled={busy}
                          onClick={() => void handleModelAction(m.id, 'delete')}
                          className="btn text-[10px] py-0.5 px-2"
                        >
                          Delete
                        </button>
                      )}
                      {m.installed && m.purpose === 'stt' && m.runtimeSupported && (
                        <button
                          type="button"
                          onClick={() => onUpdatePrefs({ sttMode: 'local_whisper', sttModel: m.id })}
                          className="btn text-[10px] py-0.5 px-2"
                          style={prefs.sttMode === 'local_whisper' && prefs.sttModel === m.id ? { borderColor: 'var(--accent)' } : undefined}
                        >
                          Use as STT
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
};
