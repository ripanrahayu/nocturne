import { useEffect, useRef, useState } from "react";
import type { Attachment, Settings } from "../lib/types";
import { estimateTokens, readFileAsAttachment } from "../lib/utils";
import { supportsVision } from "../lib/providers";
import { useDictation } from "../lib/dictation";
import { t } from "../lib/i18n";
import { IconMic, IconPaperclip, IconSend, IconSlash, IconStop, IconX } from "./Icons";

/**
 * How few requests remain before the hourly budget is worth mentioning.
 *
 * The proxy allows 60 an hour. A counter that is always visible becomes
 * wallpaper and stops being read; one that appears at 10 is late enough to be a
 * real signal and early enough to change what you do next.
 */
const LOW_RATE = 10;

interface Props {
  onSend: (text: string, attachments: Attachment[]) => void;
  onStop: () => void;
  busy: boolean;
  disabled?: boolean;
  contextLimit: number;
  /**
   * The draft lives *here*, not in App.
   *
   * It used to be App state, which meant every keystroke re-rendered the whole
   * application: the sidebar, every message, every syntax-highlighted code
   * block, every artifact iframe. Typing in a long chat was visibly slow and
   * nothing else was to blame. A text field's value is nobody else's business
   * until it is sent, so it stays local and App only hears about it on send.
   *
   * `draft` remains as a seed for the rare case where App needs to set the
   * text itself; `fillTick` is what actually applies it.
   */
  draft?: string;
  onOpenLibrary: () => void;
  /** BCP-47 tag for dictation, following the interface language. */
  dictationLang?: string;
  /**
   * Settings, so dictation can fall back to recording and uploading.
   *
   * Passed whole rather than as a key: the microphone button has to answer
   * "can this work at all", which depends on the switch, the key and the model
   * together, and unwrapping that at every call site is how one of them gets
   * forgotten.
   */
  settings?: Settings | null;
  /**
   * Changes whenever a reply starts being read aloud. Dictation and speech
   * share the platform audio path on Android, and leaving the mic live while
   * the phone talks back leaves the listening strip on screen indefinitely.
   */
  muteDictation?: number;
  /**
   * Remaining requests in the proxy's hourly budget, when it reports one.
   *
   * Null for a personal API key: there is no budget of ours to count when the
   * request is going to somebody else's account. Shown only once the number
   * matters — a permanent "60 left" is noise, and noise is what makes a real
   * warning invisible.
   */
  rateLeft?: { remaining: number; limit: number; resetAt: number | null } | null;
  /**
   * Bumped when something outside the composer filled the draft (a suggestion
   * card, a saved preset). Filling the box and stopping there left people
   * unsure whether it had been sent, so the caret is moved to the end and the
   * field focused — it now reads unmistakably as a draft waiting for them.
   */
  fillTick?: number;
  /**
   * A counter that means "append `appendText` to whatever is in the box". A
   * preset is added to the sentence the user already started, not swapped for
   * it, and since the box owns its own value App cannot do the appending.
   */
  appendTick?: number;
  appendText?: string;
  /** The active model; images are only accepted by some. */
  model?: string;
  /** Opens the model and effort sheet. */
  onOpenModel?: () => void;
  modelLabel?: string;
  effortLabel?: string;
  /**
   * Agent mode: when on, sends go through the browser agent loop, so the
   * current provider can create and edit files in the workspace. Hidden
   * for the Agent provider itself — it already runs its own loop in Codex.
   */
  agentMode?: boolean;
  onToggleAgentMode?: () => void;
}

export function Composer({
  fillTick = 0,
  appendTick = 0,
  appendText = "",
  onSend,
  onStop,
  busy,
  disabled,
  contextLimit,
  draft = "",
  onOpenLibrary,
  dictationLang = "id-ID",
  settings = null,
  muteDictation = 0,
  rateLeft = null,
  model,
  onOpenModel,
  modelLabel,
  effortLabel,
  agentMode = false,
  onToggleAgentMode,
}: Props) {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Set by onTouchEnd so the synthesised click that follows a touch does
  // not toggle the Agent switch a second time. It clears itself shortly
  // after, so a later real click still works.
  const touchToggleRef = useRef(false);
  // Start point of the current touch on the toggle: a touch that moves
  // is a scroll ending on the button, not a tap, so it must not toggle.
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const [text, setTextValue] = useState<string>(draft ?? "");
  const textRef = useRef(text);
  textRef.current = text;
  /* Named for old call sites below; it is only ever the local setter now. */
  const setDraft = setTextValue;
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  /*
   * The recognition callbacks are created once, on the first press, and keep
   * whatever `draft` was at that moment. This ref keeps them looking at the
   * live value instead.
   */
  const draftRef = useRef(text);
  draftRef.current = text;

  /*
   * Dictation appends to whatever is already typed rather than replacing it:
   * people speak a sentence and then type a file name, or the other way
   * round. A space separates the two so words do not fuse.
   */
  const dictation = useDictation((text) => {
    /*
     * `setDraft` is a plain setter taking a string, not a reducer: passing it a
     * function set the draft to `[object Function]`'s stringified body, which
     * React renders as an unchanged box. Reading the current value from the
     * render scope is correct here because a phrase only lands on a finished
     * result event, never mid-keystroke holding a stale closure for long.
     */
    const base = draftRef.current;
    setDraft((base ? base.replace(/\s*$/, " ") : "") + text + " ");
  }, dictationLang, settings);

  /*
   * Speaking over the microphone produces nothing usable: the recogniser hears
   * the phone and transcribes the reply into the draft. It also strands the
   * listening strip, which is what "waiting for a voice" forever looked like.
   */
  useEffect(() => {
    if (muteDictation > 0) dictation.stop();
    // dictation.stop is stable; re-running on every render would cut real input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [muteDictation]);

  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 260)}px`;
  }, [text]);

  /*
   * Someone filled the box from outside: take the seed, then put the caret at
   * the end and focus, so the text reads as a draft to edit rather than
   * something already sent. Keyed on fillTick alone — draft is only a seed and
   * must not fight the user's typing.
   */
  useEffect(() => {
    if (!appendTick) return;
    setTextValue((cur) => (cur ? `${cur.replace(/\s+$/, "")}\n\n${appendText}` : appendText));
    /*
     * Focus and caret as well.
     *
     * Only the fill path used to focus. A starter card or a preset put the text
     * in the box and left the keyboard down, so on a phone it looked as if the
     * tap had done nothing at all — the box was below the fold and empty from
     * the user is point of view.
     */
    const ta = taRef.current;
    if (ta) {
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
        ta.scrollTop = ta.scrollHeight;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appendTick]);

  useEffect(() => {
    if (!fillTick) return;
    if (typeof draft === "string") setTextValue(draft);
    const ta = taRef.current;
    if (!ta) return;
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
      ta.scrollTop = ta.scrollHeight;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fillTick]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        taRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const submit = () => {
    const body = text.trim();
    if ((!text && attachments.length === 0) || busy || disabled) return;
    onSend(body, attachments);
    setTextValue("");
    setAttachments([]);
    requestAnimationFrame(() => taRef.current?.focus());
  };

  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    setAttachError(null);
    for (const file of Array.from(files)) {
      if (file.size > 40 * 1024 * 1024) {
        setAttachError(t("composer.tooBig", { name: file.name }));
        continue;
      }
      try {
        const att = await readFileAsAttachment(file);
        setAttachments((prev) => [...prev, att]);
      } catch (err) {
        setAttachError((err as Error).message);
      }
    }
    if (fileRef.current) fileRef.current.value = "";
  };

  // Attaching a picture to a text-only model silently does nothing, which
  // looks like the app lost the file. Say it before sending.
  const images = attachments.filter((a) => a.mime.startsWith("image/"));
  const blindImages = !!model && !supportsVision(model) && images.length > 0;

  /*
   * Debounced. estimateTokens walks the whole draft, and running it on every
   * keystroke of a long message is exactly the kind of work that makes typing
   * feel heavy on a phone. 300 ms after typing stops is soon enough to be
   * invisible and late enough to be free.
   */
  const [tokenEst, setTokenEst] = useState(0);
  useEffect(() => {
    const id = setTimeout(() => {
      setTokenEst(
        estimateTokens(text) + attachments.reduce((n, a) => n + estimateTokens(a.text ?? ""), 0),
      );
    }, 300);
    return () => clearTimeout(id);
  }, [text, attachments]);
  const nearLimit = contextLimit > 0 && tokenEst > contextLimit;

  return (
    <div className="composer-wrap">
      <div className="composer">
        {blindImages && (
          <div className="attach-warn" role="status">
            {t("composer.visionWarnFull", { model: model?.split("/").pop() ?? "" })}
          </div>
        )}
        {attachments.length > 0 && (
          <div className="attachment-chips" style={{ padding: "0 6px 6px" }}>
            {attachments.map((a) => (
              <div className="chip" key={a.id}>
                {a.data && a.mime.startsWith("image/") ? (
                  <img src={`data:${a.mime};base64,${a.data}`} alt="" />
                ) : null}
                <span>{a.name}</span>
                <button
                  className="x"
                  onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}
                  aria-label={t("composer.removeAttachment")}
                >
                  <IconX size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        {attachError && (
          <div style={{ fontSize: 12, color: "var(--error)", padding: "0 8px 6px" }}>
            {attachError}
          </div>
        )}

        <textarea
          ref={taRef}
          data-fill-tick={fillTick}
          value={text}
          placeholder={t("composer.placeholder")}
          rows={1}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Enter inserts a newline; only Shift+Enter sends.
            if (e.key === "Enter" && e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          onPaste={(e) => {
            const items = e.clipboardData?.items;
            if (!items) return;
            const files: File[] = [];
            for (const item of Array.from(items)) {
              if (item.kind === "file") {
                const f = item.getAsFile();
                if (f) files.push(f);
              }
            }
            if (files.length) {
              const dt = new DataTransfer();
              files.forEach((f) => dt.items.add(f));
              addFiles(dt.files);
            }
          }}
        />

        {dictation.listening && (
          <div className="dictation-live" role="status" aria-live="polite">
            <span className="dictation-bars" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span className="dictation-label">{dictation.status || t("composer.listening")}</span>
            {dictation.interim && <em className="dictation-interim">{dictation.interim}</em>}
            {/* A visible way out. Before this the strip could pulse forever with
                no control that would end it. */}
            <button type="button" className="dictation-stop" onClick={dictation.stop}>
              {t("composer.dictStop")}
            </button>
          </div>
        )}

        {dictation.error && (
          <p className="dictation-note bad" role="alert">
            {dictation.error}
          </p>
        )}

        <div className="composer-row">
          {onOpenModel && modelLabel && (
            <button
              type="button"
              className="model-trigger"
              onClick={onOpenModel}
              title={t("model.sheetTitle")}
            >
              <span className="model-trigger-name">{modelLabel}</span>
              {effortLabel && (
                <>
                  <span className="model-trigger-dot">·</span>
                  <span className="model-trigger-effort">{effortLabel}</span>
                </>
              )}
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            accept="image/*,.txt,.md,.json,.js,.jsx,.ts,.tsx,.py,.c,.cpp,.h,.hpp,.cs,.go,.rs,.java,.kt,.rb,.php,.sh,.sql,.yml,.yaml,.toml,.html,.css,.xml,.csv,.log,.zip"
            onChange={(e) => addFiles(e.target.files)}
          />
          {/*
            * The token counter and "Enter to send" used to sit here, and on a
            * phone they wrapped onto two lines next to the send button. Nobody
            * needs a live token estimate while typing; the context bar at the
            * top of the thread already warns before the limit. Dropping them
            * also leaves room to move the microphone to the right, where a
            * thumb looking for Send already is.
            */}
          {/*
            * The shared budget, shown only when it is running low.
            *
            * Before this, the limit was invisible until it refused you, and the
            * refusal arrived mid-sentence with no warning. Ten is late enough
            * to be a real signal and early enough to change what you do next.
            */}
          {rateLeft && rateLeft.remaining <= LOW_RATE && (
            <span
              className="composer-hint"
              style={{ color: rateLeft.remaining <= 3 ? "var(--ember)" : undefined }}
              title={
                rateLeft.resetAt
                  ? t("composer.resets", { time: new Date(rateLeft.resetAt).toLocaleTimeString() })
                  : undefined
              }
            >
              {t("composer.rateLeft", { n: rateLeft.remaining, limit: rateLeft.limit })}
            </span>
          )}

          {nearLimit && (
            <span className="composer-hint" style={{ color: "var(--ember)" }}>
              {t("composer.longInput")}
            </span>
          )}

          {/*
            * Attach and the prompt library sit with the other actions on the
            * right: the model label owns the left of the row on its own, so
            * what you can press is all under one thumb.
            */}
          <button
            className="icon-btn"
            title={t("composer.attach")}
            onClick={() => fileRef.current?.click()}
            disabled={busy}
          >
            <IconPaperclip size={16} />
          </button>
          <button
            className="icon-btn"
            title={t("composer.libraryTitle")}
            onClick={onOpenLibrary}
          >
            <IconSlash size={16} />
          </button>

  {/* Mode toggle: rendered for every provider, including the Agent
      provider - hiding it for Sol left no Agent button to tap at all.
      Always tappable on a direct tap, even while a turn streams
      (it only affects the next turn). onMouseDown keeps the tap from
      being swallowed by textarea focus on touch; onTouchEnd toggles
      on the first touch, for taps whose synthesised click the soft
      keyboard swallows. */}
          {onToggleAgentMode && (
            <button
              type="button"
              className={`agent-toggle${agentMode ? " on" : ""}`}
      onClick={() => {
        if (touchToggleRef.current) {
          // Already toggled by onTouchEnd for this tap; the synthesised
          // click must not toggle it back.
          touchToggleRef.current = false;
          return;
        }
        onToggleAgentMode();
      }}
      onTouchStart={(e) => {
    const t = e.changedTouches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  }}
  onTouchEnd={(e) => {
    const t = e.changedTouches[0];
    const s = touchStartRef.current;
    touchStartRef.current = null;
    // A touch that moved is a scroll ending on the toggle, not a tap.
    if (s && (Math.abs(t.clientX - s.x) > 10 || Math.abs(t.clientY - s.y) > 10)) {
      return;
    }
        // Toggle on the touch itself: when the soft keyboard is open the
        // first tap is spent dismissing it and no click is synthesised.
        e.preventDefault();
        touchToggleRef.current = true;
        window.setTimeout(() => {
          touchToggleRef.current = false;
        }, 500);
        onToggleAgentMode();
      }}
              onMouseDown={(e) => e.preventDefault()}
              title={t("agentMode.hint")}
              aria-pressed={agentMode}
            >
              {t("agentMode.label")}
            </button>
          )}

          <button
            className={`icon-btn mic-btn${dictation.listening ? " live" : ""}`}
            title={
              dictation.listening
                ? t("composer.stopDictate")
                : dictation.supported
                  ? t("composer.dictate")
                  : dictation.mode === "server"
                    ? t("composer.dictateServer")
                    : t("composer.noDictation")
            }
            aria-pressed={dictation.listening}
            onClick={dictation.toggle}
            disabled={busy}
          >
            <IconMic size={16} />
          </button>

          {busy ? (
            <button className="send-btn stop" onClick={onStop} title={t("composer.stop")}>
              <IconStop size={15} />
            </button>
          ) : (
            <button
              className="send-btn"
              onClick={submit}
              disabled={disabled || (!text.trim() && attachments.length === 0)}
              title={t("composer.send")}
            >
              <IconSend size={16} />
            </button>
          )}
        </div>
      </div>
      <div className="disclaimer">
        {t("foot.local")}
      </div>
    </div>
  );
}
