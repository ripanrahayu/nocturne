import { useCallback, useEffect, useRef, useState } from "react";
import { RATE_VALUE, getSpeechRate, getVoiceURI } from "./voice";

/**
 * Reading a reply aloud through the browser's own speech synthesis.
 *
 * The counterpart to dictation and built the same way: no server, no audio
 * files, no key. `speechSynthesis` ships with every browser that matters, and
 * the voices are the platform's.
 *
 * Two behaviours are deliberate:
 *
 * - Reading is chunked. Chrome silently drops an utterance longer than roughly
 *   15 seconds of speech on Android and iOS cuts at similar lengths, so a long
 *   answer read in one go just stops halfway with no error. Splitting on
 *   sentence boundaries and queueing the pieces keeps the whole reply audible.
 * - Markdown is stripped before speaking. Nobody wants to hear "asterisk
 *   asterisk important asterisk asterisk".
 */

/** Trim the markup that would be read out literally. */
function spokenText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " (kode) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|__|\*|_|~~)/g, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Split into pieces small enough that no engine times out mid-sentence. */
function chunk(text: string, size = 220): string[] {
  const parts: string[] = [];
  // Sentence-ish boundaries first, so the reading keeps its rhythm.
  const sentences = text.match(/[^.!?\n]+[.!?]*\s*|\n+/g) ?? [text];
  let buffer = "";
  for (const s of sentences) {
    if ((buffer + s).length > size && buffer) {
      parts.push(buffer);
      buffer = s;
    } else {
      buffer += s;
    }
  }
  if (buffer.trim()) parts.push(buffer);
  return parts.filter((p) => p.trim().length > 0);
}

export interface Speaking {
  supported: boolean;
  speaking: boolean;
  /** id of the message being read, so only its button shows "stop" */
  speakingId: string | null;
  speak: (id: string, text: string) => void;
  stop: () => void;
  toggle: (id: string, text: string) => void;
}

export function useSpeech(lang: string): Speaking {
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const supported = typeof window !== "undefined" && "speechSynthesis" in window;
  const voice = useRef<SpeechSynthesisVoice | null>(null);

  /*
   * Voices load asynchronously. Picking one at mount usually gets an empty list,
   * so the first reply would be read in the default system voice — often
   * English, mangling Indonesian. Re-pick when the list arrives.
   */
  useEffect(() => {
    if (!supported) return;
    const pick = () => {
      const all = window.speechSynthesis.getVoices();
      /*
       * A voice the user chose by hand beats anything we would have guessed, but
       * only while that voice still exists — browsers drop and reinstall voice
       * packs, and a stored URI that resolves to nothing would leave the reply
       * silent rather than wrong-sounding. Falling through to the language match
       * is the safer failure.
       */
      const chosen = getVoiceURI();
      const preferred = chosen ? all.find((v) => v.voiceURI === chosen) : undefined;
      const exact = all.find((v) => v.lang.replace("_", "-") === lang);
      const loose = all.find((v) => v.lang.replace("_", "-").startsWith(lang.slice(0, 2)));
      voice.current = preferred ?? exact ?? loose ?? null;
    };
    pick();
    window.speechSynthesis.addEventListener("voiceschanged", pick);
    return () => {
      window.speechSynthesis.removeEventListener("voiceschanged", pick);
      window.speechSynthesis.cancel();
    };
  }, [supported, lang]);

  const stop = useCallback(() => {
    if (!supported) return;
    window.speechSynthesis.cancel();
    setSpeakingId(null);
  }, [supported]);

  const speak = useCallback(
    (id: string, text: string) => {
      if (!supported) return;
      // Starting a new reply must not talk over the old one.
      window.speechSynthesis.cancel();
      const pieces = chunk(spokenText(text));
      if (pieces.length === 0) return;

      setSpeakingId(id);
      const voiced = voice.current;
      pieces.forEach((piece, i) => {
        const u = new SpeechSynthesisUtterance(piece);
        if (voiced) u.voice = voiced;
        u.lang = voiced?.lang ?? lang;
        u.rate = RATE_VALUE[getSpeechRate()];
        if (i === pieces.length - 1) {
          // Only the last piece clears the state, otherwise the button would
          // flip back to "read" while the rest is still being spoken.
          u.onend = () => setSpeakingId(null);
        }
        u.onerror = () => setSpeakingId(null);
        window.speechSynthesis.speak(u);
      });
    },
    [supported, lang],
  );

  const toggle = useCallback(
    (id: string, text: string) => {
      if (speakingId === id) stop();
      else speak(id, text);
    },
    [speakingId, speak, stop],
  );

  return { supported, speaking: speakingId !== null, speakingId, speak, stop, toggle };
}
