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

/**
 * `onNoVoice` is called when the device accepts speak() and produces no audio
 * at all — an empty voice list and a silent engine, which is common on Android
 * builds without a speech data pack. The caller shows a message; silence is not
 * an acceptable outcome for a button the user just pressed.
 */
export function useSpeech(lang: string, onNoVoice?: () => void): Speaking {
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const supported = typeof window !== "undefined" && "speechSynthesis" in window;
  const voice = useRef<SpeechSynthesisVoice | null>(null);
  /* Bumped on every speak()/stop(), so events from a cancelled read cannot
     reset the state of the read that replaced it. */
  const readSession = useRef(0);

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
      /*
       * Resolving to null is not a failure: an utterance with no explicit voice
       * is spoken by the engine's default, which is the right behaviour when a
       * device has no pack for the chosen language at all. Storing a hard null
       * and refusing to speak was what left the strip on "waiting" forever.
       */
      const chosen = getVoiceURI();
      const preferred = chosen ? all.find((v) => v.voiceURI === chosen) : undefined;
      const exact = all.find((v) => v.lang.replace("_", "-") === lang);
      const loose = all.find((v) => v.lang.replace("_", "-").startsWith(lang.slice(0, 2)));
      voice.current = preferred ?? exact ?? loose ?? null;
    };
    pick();
    window.speechSynthesis.addEventListener("voiceschanged", pick);
    /*
     * Some Android builds fire voiceschanged before the listener is attached,
     * or never fire it at all until something has been spoken. Polling twice
     * after mount costs nothing and covers both.
     */
    const timers = [setTimeout(pick, 120), setTimeout(pick, 900)];
    return () => {
      timers.forEach(clearTimeout);
      window.speechSynthesis.removeEventListener("voiceschanged", pick);
      window.speechSynthesis.cancel();
    };
  }, [supported, lang]);

  const stop = useCallback(() => {
    if (!supported) return;
    readSession.current++;
    window.speechSynthesis.cancel();
    setSpeakingId(null);
  }, [supported]);

  const speak = useCallback(
    (id: string, text: string) => {
      if (!supported) return;
      const synth = window.speechSynthesis;
      const session = ++readSession.current;
      // Chrome stays paused after a cancel; without this the next read is silent.
      synth.cancel();
      synth.resume();
      const pieces = chunk(spokenText(text));
      if (pieces.length === 0) return;

      /*
       * If the list is still empty, look once more right now. getVoices() is
       * synchronous, so this is cheap and usually succeeds by the time the user
       * has tapped anything.
       */
      if (!voice.current) {
        const all = synth.getVoices();
        voice.current = all.find((v) => v.lang.replace("_", "-").startsWith(lang.slice(0, 2))) ?? null;
      }

      setSpeakingId(id);
      const voiced = voice.current;
      let failed = false;
      /*
       * Did any audio actually start?
       *
       * Android hands back an empty getVoices() and then accepts speak() in
       * silence for the rest of the session — no start event, no end, no error.
       * The button flipped to "stop reading" and nothing was ever heard, which
       * reads as a broken app rather than a device with no speech data
       * installed. `spokeAnything` is set by the first utterance that really
       * starts, so the timeout below can tell "not yet" from "never".
       */
      let spokeAnything = false;
      pieces.forEach((piece, i) => {
        const u = new SpeechSynthesisUtterance(piece);
        /*
         * A voice belongs to the language it was installed for. Assigning an
         * Indonesian voice while lang says en-US makes the engine reject the
         * utterance on some builds, so the voice decides the language when there
         * is one, and the preference only fills the gap.
         */
        if (voiced) {
          u.voice = voiced;
          u.lang = voiced.lang;
        } else {
          u.lang = lang;
        }
        u.rate = RATE_VALUE[getSpeechRate()];
        u.onstart = () => {
          spokeAnything = true;
        };
        if (i === pieces.length - 1) {
          // Only the last piece clears the state, otherwise the button would
          // flip back to "read" while the rest is still being spoken.
          u.onend = () => {
            if (readSession.current === session) setSpeakingId(null);
          };
        }
        u.onerror = () => {
          // cancel() for a newer read fires error events on these utterances;
          // they must not reset the read that replaced them.
          if (readSession.current !== session) return;
          failed = true;
          setSpeakingId(null);
        };
        synth.speak(u);
      });

      /*
       * Some engines accept speak() and then drop the queue silently: no start,
       * no end, no error. Rather than leave a dead strip running, check shortly
       * after that anything is actually happening and clear the state if not, so
       * the button returns to "read" instead of freezing on "waiting".
       */
      setTimeout(() => {
        if (readSession.current !== session) return;
        if (failed) return;
        if (synth.speaking || synth.pending || synth.paused) return;
        /*
         * Nothing is playing and nothing ever started. Say so instead of
         * quietly resetting: the user needs to know the device has no voice for
         * this language, and that is a thing they can fix in Android settings.
         */
        if (!spokeAnything) onNoVoice?.();
        setSpeakingId(null);
      }, 2500);
    },
    [supported, lang, onNoVoice],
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
