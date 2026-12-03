import { useCallback, useEffect, useRef, useState } from 'react';

function getSpeechSynthesis(
  win: { speechSynthesis?: SpeechSynthesis } | undefined = typeof window === 'undefined' ? undefined : window,
): SpeechSynthesis | null {
  if (!win || !('speechSynthesis' in win)) return null;
  return win.speechSynthesis ?? null;
}

/** True only when both SpeechSynthesis and SpeechSynthesisUtterance are available. */
export function isSpeechSynthesisSupported(
  win: { speechSynthesis?: SpeechSynthesis } | undefined = typeof window === 'undefined' ? undefined : window,
): boolean {
  return getSpeechSynthesis(win) !== null && typeof SpeechSynthesisUtterance !== 'undefined';
}

/** Pick the highest-quality English synthesis voice when voices are available. */
export function selectPreferredSpeechVoice(voices: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  return voices.find(v => v.lang === 'en-US' && /natural|neural|premium/i.test(v.name))
    ?? voices.find(v => v.lang.startsWith('en')) ?? null;
}

/** Safely invoke a Web Speech Synthesis operation when the engine is available. */
function cancelSpeechSafely(): void {
  try {
    getSpeechSynthesis()?.cancel?.();
  } catch {
    // Ignore engines that throw when speech synthesis is disabled or uninitialized.
  }
}

/**
 * Phase 15B — Agent speech via Web Speech Synthesis.
 * Queue-based (one utterance at a time), per-agent stable pitch so
 * teammates sound distinct, global mute, hard length cap, no backlog.
 */
export function useAgentSpeech() {
  const [muted, setMutedState] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const mutedRef = useRef(false);
  const queueRef = useRef<{ text: string; pitch: number }[]>([]);
  const busyRef = useRef(false);
  // Self-reference for pump's onend handler — react-hooks/immutability forbids
  // a useCallback touching its own binding, so the recursion goes through a ref.
  const pumpRef = useRef<() => void>(() => {});

  // Warm the voice list when Web Speech Synthesis is supported in this environment.
  useEffect(() => {
    const synth = getSpeechSynthesis();
    if (!synth) return;
    const warm = () => {
      try {
        synth.getVoices?.();
      } catch {
        // Ignore browser speech engines that block voice enumeration.
      }
    };
    warm();
    if ('onvoiceschanged' in synth) {
      synth.onvoiceschanged = warm;
    }
    return () => {
      if ('onvoiceschanged' in synth && synth.onvoiceschanged === warm) {
        synth.onvoiceschanged = null;
      }
    };
  }, []);

  useEffect(() => () => cancelSpeechSafely(), []);

  /** Mute is an EVENT-TIME state change (not an effect): flipping it must take
   *  effect synchronously for in-flight speak() calls, and the queue flush +
   *  setSpeaking belong beside it (react-hooks/set-state-in-effect). */
  const setMuted = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    const value = typeof next === 'function' ? next(mutedRef.current) : next;
    mutedRef.current = value;
    if (value) {
      cancelSpeechSafely();
      queueRef.current = []; busyRef.current = false; setSpeaking(false);
    }
    setMutedState(value);
  }, []);

  const pickVoice = () => {
    const synth = getSpeechSynthesis();
    if (!synth?.getVoices) return null;
    try {
      return selectPreferredSpeechVoice(synth.getVoices());
    } catch {
      return null;
    }
  };

  const pump = useCallback(() => {
    if (busyRef.current || mutedRef.current) return;
    const synth = getSpeechSynthesis();
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
      queueRef.current = [];
      busyRef.current = false;
      setSpeaking(false);
      return;
    }
    const next = queueRef.current.shift();
    if (!next) { setSpeaking(false); return; }
    busyRef.current = true; setSpeaking(true);
    try {
      const u = new SpeechSynthesisUtterance(next.text);
      const voice = pickVoice();
      if (voice) u.voice = voice;
      u.pitch = next.pitch; u.rate = 1.02; u.volume = 0.95;
      u.onend = u.onerror = () => { busyRef.current = false; pumpRef.current(); };
      synth.speak(u);
    } catch {
      busyRef.current = false;
      setSpeaking(false);
    }
  }, []);

  // Sync the stable pump into its recursion ref (single run — pump is []-memoized).
  useEffect(() => { pumpRef.current = pump; }, [pump]);

  const speak = useCallback((text: string, agentId?: string) => {
    if (mutedRef.current || !text.trim()) return;
    // Stable per-agent pitch: hash(agentId) → 0.85–1.20.
    let h = 0; const key = agentId ?? 'system';
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
    const pitch = 0.85 + (Math.abs(h) % 8) * 0.05;
    queueRef.current.push({ text: text.slice(0, 220), pitch });
    if (queueRef.current.length > 4) queueRef.current.splice(0, queueRef.current.length - 4);
    pump();
  }, [pump]);

  return { speak, muted, setMuted, speaking };
}
