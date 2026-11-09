/**
 * How "Bacakan" should sound.
 *
 * Kept in localStorage and read at the moment of speaking rather than captured
 * when the hook mounts, so changing the speed takes effect on the next reply
 * instead of after a reload. It is a preference, not state: nothing re-renders
 * because it changed.
 *
 * The voice is stored by `voiceURI`, which is the only identifier the Web Speech
 * API offers that is stable across sessions on the same device. It is not stable
 * across devices, and the fallback matters: an unknown URI means "pick by
 * language", which is what the hook already knows how to do.
 */
export type SpeechRate = "slow" | "normal" | "fast";

export const RATE_VALUE: Record<SpeechRate, number> = {
  slow: 0.8,
  normal: 1,
  fast: 1.3,
};

const RATE_KEY = "nocturne.speech.rate.v1";
const VOICE_KEY = "nocturne.speech.voice.v1";

export function getSpeechRate(): SpeechRate {
  try {
    const raw = localStorage.getItem(RATE_KEY);
    if (raw === "slow" || raw === "normal" || raw === "fast") return raw;
  } catch {
    /* private mode */
  }
  return "normal";
}

export function setSpeechRate(rate: SpeechRate): void {
  try {
    localStorage.setItem(RATE_KEY, rate);
  } catch {
    /* nothing we can do, and not worth failing a settings screen over */
  }
}

export function getVoiceURI(): string | null {
  try {
    return localStorage.getItem(VOICE_KEY);
  } catch {
    return null;
  }
}

export function setVoiceURI(uri: string | null): void {
  try {
    if (uri) localStorage.setItem(VOICE_KEY, uri);
    else localStorage.removeItem(VOICE_KEY);
  } catch {
    /* see above */
  }
}

/**
 * The voices worth offering for a language.
 *
 * Filtered rather than listed wholesale: a phone can expose sixty voices across
 * a dozen languages, and a picker full of them is a picker nobody uses. Voices
 * whose language starts with the two-letter code are close enough — "id-ID" and
 * "id" are the same speaker.
 */
export function voicesFor(lang: string): SpeechSynthesisVoice[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  const prefix = lang.slice(0, 2).toLowerCase();
  return window.speechSynthesis
    .getVoices()
    .filter((v) => v.lang.replace("_", "-").toLowerCase().startsWith(prefix));
}
