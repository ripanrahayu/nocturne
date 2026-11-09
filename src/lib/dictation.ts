import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Dictation through the browser's own speech recognition.
 *
 * No audio reaches our servers — there are none. On Chrome and Safari the
 * engine belongs to the platform (Google or Apple), which is the same thing the
 * phone keyboard already does, and it is the only route to dictation on the web
 * without shipping a model.
 *
 * Three failures shaped this file, and each one is worth knowing about before
 * changing it:
 *
 * 1. `setDraft` takes a string, not a function. Handing it a function wrote a
 *    stringified function into the draft, so the button lit up and the box
 *    stayed empty with no error anywhere.
 * 2. `continuous = true` on Chrome Android keeps the session open and never
 *    marks a result final while it waits for more speech, so `onresult` never
 *    fired. One phrase per session instead.
 * 3. Worst of the three: the recogniser object was created once and cached
 *    forever. After it ended, calling `start()` on that spent object did nothing
 *    and threw nothing, so every session after the first was silently dead. A
 *    fresh object per session is the only reliable arrangement — the API is not
 *    documented as restartable and in practice is not.
 *
 * Because a dead session looks exactly like a silent room, every step reports
 * what it is doing through `status`. A user who is told "izin mikrofon ditolak"
 * can act; a user watching a pulsing bar cannot.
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
  onstart: (() => void) | null;
  onaudiostart: (() => void) | null;
};

function getRecognition(): (new () => SpeechRecognitionLike) | null {
  const w = window as any;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface Dictation {
  supported: boolean;
  listening: boolean;
  interim: string;
  error: string | null;
  /** A short line describing what the engine is doing, shown while listening. */
  status: string;
  start: () => void;
  stop: () => void;
  toggle: () => void;
}

/** No audible speech at all within this window ends the session with a message. */
const SILENCE_MS = 8000;

export function useDictation(onText: (text: string) => void, lang = "id-ID"): Dictation {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");

  const rec = useRef<SpeechRecognitionLike | null>(null);
  const wantListening = useRef(false);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  const silenceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heardAnything = useRef(false);
  /* Rolling transcript of the current session, final or interim. */
  const heardWhole = useRef("");
  /* True once the current session has handed text to the composer. */
  const delivered = useRef(false);
  const restartCount = useRef(0);
  /* When the current session opened, to tell a dead engine from a quiet room. */
  const sessionStart = useRef(0);
  /* True once the engine reported capturing audio at all. */
  const gotAudio = useRef(false);
  /* Set when the engine cancels the session itself, not when we do. */
  const engineAborted = useRef(false);

  const clearSilence = () => {
    if (silenceTimer.current) clearTimeout(silenceTimer.current);
    silenceTimer.current = null;
  };

  /** Give up on a session that produced nothing, and say why. */
  const armSilence = () => {
    clearSilence();
    silenceTimer.current = setTimeout(() => {
      if (!wantListening.current) return;
      wantListening.current = false;
      clearSilence();
      setListening(false);
      setInterim("");
      setStatus("");
      setError(
        "Tidak ada suara terdeteksi. Pastikan mikrofon tidak dipakai aplikasi lain, lalu coba lagi.",
      );
      try {
        rec.current?.abort();
      } catch {
        /* already gone */
      }
    }, SILENCE_MS);
  };

  const supported =
    typeof window !== "undefined" && getRecognition() !== null && window.isSecureContext;

  const teardown = () => {
    clearSilence();
    engineAborted.current = false;
    try {
      rec.current?.abort();
    } catch {
      /* nothing running */
    }
    rec.current = null;
  };

  /** Build a brand new recogniser. Never reuse a spent one. */
  const build = useCallback((): SpeechRecognitionLike | null => {
    const Ctor = getRecognition();
    if (!Ctor) return null;
    const r = new Ctor();
    r.lang = lang;
    r.continuous = false;
    r.interimResults = true;
    r.maxAlternatives = 1;

    r.onstart = () => {
      sessionStart.current = Date.now();
      setStatus("Mendengarkan…");
      armSilence();
    };

    /*
     * Some engines (notably Chrome on desktop) report audio start separately.
     * Treating it as proof of life stops the silence guard from firing while the
     * user is mid-sentence and the engine simply has not finalised anything yet.
     */
    r.onaudiostart = () => {
      gotAudio.current = true;
      setStatus("Mendengarkan…");
      armSilence();
    };

    r.onresult = (e: any) => {
      heardAnything.current = true;
      armSilence();
      let pending = "";
      /*
       * Everything the engine has heard in this session, final or not. Engines
       * differ wildly here: Chrome Android frequently ends a session having only
       * ever marked results interim, so a handler that waits for isFinal gets
       * nothing at all — which is exactly what "I spoke and no text arrived"
       * was. Keep the lot and emit it when the session closes.
       */
      let whole = "";
      for (let i = 0; i < e.results.length; i++) {
        const result = e.results[i];
        const text = String(result[0]?.transcript ?? "");
        whole += text;
        if (i < e.resultIndex) continue;
        if (result.isFinal) {
          const clean = text.trim();
          if (clean) {
            onTextRef.current(clean);
            delivered.current = true;
          }
          pending = "";
        } else {
          pending += text;
        }
      }
      heardWhole.current = whole.trim();
      setInterim(pending);
      setStatus(pending ? "Mendengarkan…" : "Memproses…");
    };

    r.onerror = (e: any) => {
      const code = e?.error ?? "unknown";
      /*
       * "no-speech" means the engine heard nothing this cycle. That is not a
       * failure of ours and it is not worth an error banner on the first
       * occurrence — the silence guard already covers the persistent case.
       * "aborted" is us hanging up.
       */
      /*
       * "aborted" used to be ignored outright, on the assumption it only ever
       * came from our own abort(). A device log proved otherwise: the engine
       * reported aborted on its own, 40 ms in, before we asked for anything.
       * Note it and let onend decide, because onend is where a dead engine is
       * told apart from a quiet room.
       */
      if (code === "aborted") {
        engineAborted.current = true;
        return;
      }
      if (code === "no-speech") {
        setStatus("Belum ada suara…");
        return;
      }
      wantListening.current = false;
      clearSilence();
      setListening(false);
      setInterim("");
      setStatus("");
      if (code === "not-allowed" || code === "service-not-allowed") {
        setError(
          "Izin mikrofon ditolak. Buka pengaturan situs di browser dan izinkan mikrofon, " +
            "atau pakai mic keyboard di kolom pesan.",
        );
      } else if (code === "network") {
        setError("Dikte butuh koneksi internet di browser ini.");
      } else if (code === "language-not-supported") {
        setError("Browser ini tidak mendukung bahasa dikte yang dipilih.");
      } else if (code === "audio-capture") {
        setError("Mikrofon tidak terbaca. Mungkin sedang dipakai aplikasi lain.");
      } else {
        setError(`Dikte berhenti: ${code}`);
      }
    };

    r.onend = () => {
      setInterim("");
      /*
       * Nothing was ever marked final, but words were heard. Hand them over
       * rather than dropping them on the floor: the user spoke, and the draft
       * staying empty is indistinguishable from a broken microphone.
       */
      const loose = heardWhole.current;
      if (loose && !delivered.current) onTextRef.current(loose);
      delivered.current = false;
      heardWhole.current = "";

      if (!wantListening.current) {
        clearSilence();
        setListening(false);
        setStatus("");
        return;
      }
      /*
       * The engine ended a phrase. Start a fresh one on a *new* object — see
       * note 3 at the top of the file.
       */
      /*
       * A session that ends within 300 ms without ever reporting audio is not a
       * quiet room: the engine was refused the microphone. Restarting it can
       * only repeat the same refusal, so stop and say so instead of spinning.
       * This is what a device log showed: onstart, then "aborted" 40 ms later,
       * twenty-four times, with no onaudiostart ever.
       */
      const diedAtOnce =
        !gotAudio.current &&
        (engineAborted.current || (sessionStart.current > 0 && Date.now() - sessionStart.current < 300));
      if (diedAtOnce) {
        wantListening.current = false;
        clearSilence();
        setListening(false);
        setStatus("");
        /*
         * Named the browser, not "Chrome": the same failure happens in Kiwi and
         * anywhere else on Android, because the recogniser is a platform
         * service, not a Chrome feature. And the honest last line is that the
         * keyboard has a working microphone even when this API does not.
         */
        setError(
          "Mikrofon tidak bisa dipakai untuk dikte di browser ini. Izin situs mungkin sudah " +
            "diberikan, tetapi layanan pengenal suara Android belum aktif — cek izin mikrofon " +
            "untuk browser di Pengaturan HP, dan pastikan Google (Play Services) tidak dimatikan. " +
            "Sementara itu, pakai mic keyboard di kolom pesan.",
        );
        return;
      }

      restartCount.current += 1;
      if (restartCount.current > 40) {
        // A restart loop that never produces a result is a dead engine, not a
        // talkative user. Better to stop than to spin.
        wantListening.current = false;
        clearSilence();
        setListening(false);
        setStatus("");
        setError("Dikte berhenti sendiri berkali-kali. Coba tutup lalu buka lagi halaman ini.");
        return;
      }
      setStatus(heardAnything.current ? "Mendengarkan…" : "Menunggu suara…");
      // A restarted session starts clean; otherwise the first phrase is never sent.
      heardWhole.current = "";
      delivered.current = false;
      gotAudio.current = false;
      sessionStart.current = 0;
      setTimeout(() => {
        if (!wantListening.current) return;
        const next = build();
        if (!next) {
          wantListening.current = false;
          setListening(false);
          setStatus("");
          return;
        }
        rec.current = next;
        try {
          next.start();
        } catch {
          wantListening.current = false;
          clearSilence();
          setListening(false);
          setStatus("");
        }
      }, 260);
    };

    return r;
  }, [lang]);

  const stop = useCallback(() => {
    wantListening.current = false;
    clearSilence();
    setInterim("");
    setStatus("");
    setListening(false);
    teardown();
  }, []);

  const start = useCallback(() => {
    setError(null);
    setInterim("");
    setStatus("Meminta izin mikrofon…");
    heardAnything.current = false;
    heardWhole.current = "";
    delivered.current = false;
    gotAudio.current = false;
    engineAborted.current = false;
    sessionStart.current = 0;
    restartCount.current = 0;
    wantListening.current = true;

    teardown();
    const r = build();
    if (!r) {
      wantListening.current = false;
      setStatus("");
      setError("Browser ini tidak punya pengenal suara. Coba Chrome, Edge atau Safari.");
      return;
    }
    rec.current = r;

    try {
      r.start();
      setListening(true);
      armSilence();
    } catch (err) {
      const name = (err as { name?: string })?.name ?? "";
      if (name === "InvalidStateError") {
        // Already running: the button should reflect the truth.
        setListening(true);
        armSilence();
        return;
      }
      wantListening.current = false;
      teardown();
      setListening(false);
      setStatus("");
      setError(
        name === "NotAllowedError"
          ? "Mikrofon butuh HTTPS dan izin. Cek ikon gembok di address bar."
          : `Browser menolak memulai dikte (${name || "tanpa alasan"}). Coba Chrome atau Safari.`,
      );
    }
  }, [build]);

  const toggle = useCallback(() => {
    if (listening) {
      stop();
      return;
    }
    if (!getRecognition()) {
      setError("Browser ini tidak punya pengenal suara. Coba Chrome, Edge atau Safari.");
      return;
    }
    if (typeof window !== "undefined" && !window.isSecureContext) {
      setError("Dikte butuh HTTPS. Buka lewat https:// atau localhost.");
      return;
    }
    start();
  }, [listening, start, stop]);

  // Never leave the microphone open after the composer unmounts.
  useEffect(
    () => () => {
      wantListening.current = false;
      clearSilence();
      try {
        rec.current?.abort();
      } catch {
        /* nothing to abort */
      }
    },
    [],
  );

  return { supported, listening, interim, error, status, start, stop, toggle };
}
