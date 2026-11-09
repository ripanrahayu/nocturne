import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Dictation through the browser's own speech recognition.
 *
 * No audio leaves the device for our own servers — there are none. On Chrome and
 * Safari the engine is the platform's (Google or Apple), which is the same thing
 * the phone keyboard already does, and it is the only way to get dictation on
 * the web without shipping a model.
 *
 * Handles the parts of the Web Speech API that actually differ between browsers:
 *
 * - Firefox has no implementation at all, so `supported` is false and the caller
 *   hides the button rather than offering a dead control.
 * - `continuous` is ignored by Safari, so recognition stops after a pause. It is
 *   restarted while the user still wants to talk, otherwise dictation would end
 *   after the first sentence.
 * - An interim transcript is shown as it is spoken; only finals are committed,
 *   so the caret does not fight the user's typing.
 */

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
};

function getRecognition(): (new () => SpeechRecognitionLike) | null {
  const w = window as any;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface Dictation {
  supported: boolean;
  listening: boolean;
  /** text recognised but not yet committed, for a live preview */
  interim: string;
  error: string | null;
  start: () => void;
  stop: () => void;
  toggle: () => void;
}

/**
 * @param onText called with each finished phrase, to be appended to the draft
 * @param lang BCP-47 tag; the browser needs one and guesses badly when it is
 *   missing, producing English transcriptions of Indonesian speech
 */
export function useDictation(onText: (text: string) => void, lang = "id-ID"): Dictation {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const insecure = typeof window !== "undefined" && !window.isSecureContext;
  const rec = useRef<SpeechRecognitionLike | null>(null);
  /*
   * Safari ends the session after a pause even with continuous = true. This flag
   * separates "the engine stopped on its own" from "the user pressed stop", so
   * only the latter actually ends dictation.
   */
  const wantListening = useRef(false);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  /*
   * A guard against the silent hang. If no result of any kind arrives within
   * this window, the session is dead: an engine that never calls onend would
   * leave the strip pulsing forever, which is what the user saw.
   */
  const stallTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heardAnything = useRef(false);

  const clearStall = () => {
    if (stallTimer.current) clearTimeout(stallTimer.current);
    stallTimer.current = null;
  };

  const armStall = () => {
    clearStall();
    stallTimer.current = setTimeout(() => {
      if (!wantListening.current) return;
      wantListening.current = false;
      setListening(false);
      setInterim("");
      setError(
        heardAnything.current
          ? "Tidak ada suara lagi. Ketuk mikrofon untuk melanjutkan."
          : "Tidak ada suara terdeteksi. Cek mikrofon dan coba lagi.",
      );
      try {
        rec.current?.abort();
      } catch {
        /* already gone */
      }
    }, 9000);
  };

  const supported =
    typeof window !== "undefined" && getRecognition() !== null && window.isSecureContext;

  const stop = useCallback(() => {
    wantListening.current = false;
    clearStall();
    setInterim("");
    setListening(false);
    try {
      rec.current?.stop();
    } catch {
      /* already stopped */
    }
  }, []);

  const start = useCallback(() => {
    const Ctor = getRecognition();
    if (!Ctor) return;
    setError(null);
    wantListening.current = true;

    if (!rec.current) {
      const r = new Ctor();
      r.lang = lang;
      /*
       * Continuous mode is what made the mic hang on "Mendengarkan…": Chrome on
       * Android keeps a continuous session open and never marks a result final
       * while it waits for more speech, so onresult never delivered anything and
       * onend never fired. One phrase per session, restarted when it ends, is the
       * arrangement that actually produces text.
       */
      r.continuous = false;
      r.interimResults = true;
      r.maxAlternatives = 1;

      r.onresult = (e: any) => {
        heardAnything.current = true;
        armStall();
        let pending = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const result = e.results[i];
          const text = String(result[0]?.transcript ?? "");
          if (result.isFinal) {
            /*
             * Committed one phrase at a time as it is finalised: waiting for the
             * whole session would lose everything if the tab were closed.
             */
            const clean = text.trim();
            if (clean) onTextRef.current(clean);
          } else {
            pending += text;
          }
        }
        setInterim(pending);
      };

      r.onerror = (e: any) => {
        const code = e?.error ?? "unknown";
        /*
         * "no-speech" and "aborted" are routine: silence timed out, or we
         * stopped it ourselves. Reporting those as errors trains people to
         * ignore the message that matters.
         */
        if (code === "no-speech" || code === "aborted") return;
        if (code === "not-allowed" || code === "service-not-allowed") {
          setError("Microphone permission was refused.");
        } else if (code === "network") {
          setError("Dikte di browser ini butuh koneksi internet.");
        } else if (code === "language-not-supported") {
          setError("Bahasa dikte tidak didukung browser ini.");
        } else {
          setError(`Dikte berhenti: ${code}`);
        }
        wantListening.current = false;
        clearStall();
        setListening(false);
      };

      r.onend = () => {
        setInterim("");
        /*
         * Restart only while the user still wants to talk, and only after a
         * breath. Restarting immediately in a loop is what a stuck session looks
         * like from the outside: the strip stays lit and nothing is transcribed.
         */
        if (wantListening.current) {
          setTimeout(() => {
            if (!wantListening.current) return;
            try {
              r.start();
              armStall();
              return;
            } catch {
              /* the engine refused; fall through to stopped */
            }
            wantListening.current = false;
            clearStall();
            setListening(false);
          }, 320);
          return;
        }
        clearStall();
        setListening(false);
      };

      rec.current = r;
    }

    try {
      rec.current.start();
      heardAnything.current = false;
      setListening(true);
      armStall();
    } catch (err) {
      /*
       * start() throws InvalidStateError when a session is already running —
       * that one is genuinely "already listening". Any other failure means no
       * engine is running, and pretending otherwise left a button that lit up
       * and did nothing.
       */
      const name = (err as { name?: string })?.name ?? "";
      if (name === "InvalidStateError") {
        setListening(true);
        return;
      }
      wantListening.current = false;
      setListening(false);
      setError(
        name === "NotAllowedError"
          ? "Mikrofon butuh HTTPS dan izin. Cek ikon gembok di address bar."
          : "Browser menolak memulai dikte. Coba Chrome atau Safari.",
      );
    }
  }, [lang]);

  const toggle = useCallback(() => {
    if (listening) {
      stop();
      return;
    }
    /*
     * Pressing a button that cannot work must explain itself. Silence here is
     * what made the first version look broken rather than unsupported.
     */
    if (!supported) {
      setError(
        typeof window !== "undefined" && !window.isSecureContext
          ? "Dikte butuh HTTPS. Buka lewat https:// atau localhost."
          : "Browser ini tidak punya pengenal suara. Coba Chrome, Edge atau Safari.",
      );
      return;
    }
    start();
  }, [listening, start, stop, supported]);

  // Never leave the microphone open after the composer unmounts.
  useEffect(
    () => () => {
      wantListening.current = false;
      clearStall();
      try {
        rec.current?.abort();
      } catch {
        /* nothing to abort */
      }
    },
    [],
  );

  return { supported, listening, interim, error, start, stop, toggle };
}
