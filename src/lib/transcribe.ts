/**
 * Speech-to-text providers, kept separate from the chat providers.
 *
 * They are a different shape of thing and merging them would have been wrong in
 * a way that is easy to miss until it bites:
 *
 *  - A chat provider streams a conversation back. A transcription provider takes
 *    one audio file and returns one string. Different endpoint, different body
 *    (multipart, not JSON), different failure modes.
 *  - They are chosen independently. Wanting Opus for writing and cheap Groq for
 *    dictation is a normal combination, and one dropdown cannot express it.
 *  - The chat provider list feeds the model picker, the context meter and the
 *    cost table. Groq is not a model you can chat with here, and listing it
 *    there would offer a choice that cannot work.
 *
 * The key is the user's own, stored in the same localStorage map as the chat
 * keys under its own id. It is never sent to our server: the request goes from
 * the device straight to the provider. That is the whole point of this design —
 * the alternative was a shared key on the server, which means whoever presses
 * the mic spends the owner's balance.
 */

/** The providers this client can transcribe through, in the order shown. */
export type TranscriptionProviderId = "groq" | "openai";

export interface TranscriptionProvider {
  id: TranscriptionProviderId;
  label: string;
  /** Base URL; the `/audio/transcriptions` suffix is appended by the client. */
  baseUrl: string;
  /** Model ids that this provider accepts, cheapest-and-best first. */
  models: string[];
  /** Shown under the field: why someone would pick this one. */
  note: string;
  /** Where to get a key, so the field is not a dead end. */
  keyUrl: string;
  /** Prefix the provider uses, used only as a placeholder hint. */
  keyHint: string;
}

export const TRANSCRIPTION_PROVIDERS: Record<TranscriptionProviderId, TranscriptionProvider> = {
  groq: {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    /*
     * Turbo first: $0.04/hour against $0.111/hour, and the accuracy difference
     * (12% vs 10.3% word error rate) is not something you notice while
     * dictating a prompt. Large-v3 is offered for anyone who does.
     */
    models: ["whisper-large-v3-turbo", "whisper-large-v3"],
    note: "Cheapest. About $0.04 per hour of audio, so dictation costs almost nothing.",
    keyUrl: "https://console.groq.com/keys",
    keyHint: "gsk_…",
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    models: ["whisper-1"],
    note: "Roughly nine times the price of Groq for similar accuracy. Pick it only if you already have a key.",
    keyUrl: "https://platform.openai.com/api-keys",
    keyHint: "sk-…",
  },
};

/**
 * The default is Groq: it is the one that costs a tenth of the alternative, and
 * a default that quietly spends nine times more would be a bad default.
 */
export const DEFAULT_TRANSCRIPTION_PROVIDER: TranscriptionProviderId = "groq";

/** MIME types tried in order when starting a recording. */
const CANDIDATE_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
  "audio/mpeg",
];

/**
 * Whether this browser can record audio at all.
 *
 * Checked separately from the key, because the two failures need different
 * messages: "no key" is something the user fixes in Settings, and "no recorder"
 * is the browser refusing and no setting will help.
 */
export function recordingSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.MediaRecorder !== "undefined" &&
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia
  );
}

/**
 * Read the transcription settings off a possibly-older settings object.
 *
 * Every settings blob already in localStorage predates this feature, so
 * `transcription` is missing for anyone who has used the app before today.
 * Filling the default here means no call site writes `?? groq` and gets it
 * subtly wrong, and no migration has to rewrite localStorage on first load.
 */
export function transcriptionSettings(
  s: { transcription?: Partial<TranscriptionSettingsLike> } | null | undefined,
) {
  const raw = s?.transcription ?? {};
  const provider: TranscriptionProviderId = raw.provider === "openai" ? "openai" : DEFAULT_TRANSCRIPTION_PROVIDER;
  return {
    enabled: raw.enabled === true,
    provider,
    model: raw.model?.trim() || TRANSCRIPTION_PROVIDERS[provider].models[0],
    language: raw.language ?? "id",
    apiKey: raw.apiKey ?? "",
  };
}

/**
 * Structural type for the reader above.
 *
 * Declared locally rather than imported from ./types, which imports this module:
 * the cycle would be real, and TypeScript resolves circular type imports to
 * `any` in some positions — which is exactly where a typo would hide.
 */
interface TranscriptionSettingsLike {
  enabled: boolean;
  provider: TranscriptionProviderId;
  model: string;
  language: string;
  apiKey: string;
}

/**
 * Whether dictation can run at all: it is switched on, a key is present, and
 * this browser exposes a recorder.
 *
 * The three are reported as one answer because the UI needs one decision, but
 * they are checked here together rather than at the call site so that no caller
 * can forget the recorder half and offer a button that cannot work.
 */
export function transcriptionReady(
  s: { transcription?: Partial<TranscriptionSettingsLike> } | null | undefined,
): boolean {
  const cfg = transcriptionSettings(s);
  return cfg.enabled && !!cfg.apiKey.trim() && recordingSupported();
}

/**
 * The first container this browser will actually accept.
 *
 * `isTypeSupported` is not implemented everywhere, and it returns false for
 * every candidate on some Android builds. Returning "" then lets the browser
 * choose its own default rather than failing to start — a recording in an
 * unexpected container is still a transcription, and Groq sniffs the format.
 */
function pickMimeType(): string {
  const MR = typeof window !== "undefined" ? window.MediaRecorder : undefined;
  if (!MR || typeof MR.isTypeSupported !== "function") return "";
  for (const type of CANDIDATE_TYPES) {
    if (MR.isTypeSupported(type)) return type;
  }
  return "";
}

export interface Recording {
  /** Stops the recorder and resolves with the audio, or rejects with a reason. */
  stop: () => Promise<Blob>;
  /** Stops and throws the audio away. */
  cancel: () => void;
}

/**
 * Ask for the microphone and start recording.
 *
 * Rejects with a message written for a person, not a DOMException name: the
 * three ways this fails (no permission, no device, blocked by the host app) each
 * need a different action, and "NotAllowedError" tells the reader nothing.
 */
export async function startRecording(): Promise<Recording> {
  if (!recordingSupported()) {
    throw new Error(
      "This browser cannot record audio. Try dictation with the microphone key on your keyboard instead.",
    );
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    const name = (err as Error)?.name ?? "";
    /*
     * The host app is the likely culprit, not the phone's settings.
     *
     * Android WebView only grants the microphone if the hosting application
     * implements `WebChromeClient.onPermissionRequest`. When it does not, the
     * request fails instantly with no prompt at all — which is exactly the
     * silent abort we already saw from the browser's own speech recogniser.
     * Telling someone to "check your browser permissions" would send them
     * looking in a place that cannot fix it.
     */
    if (name === "NotAllowedError" || name === "SecurityError") {
      throw new Error(
        "The microphone was refused with no prompt, which usually means the app hosting this page does not allow it. Use the microphone key on your keyboard instead.",
      );
    }
    if (name === "NotFoundError" || name === "OverconstrainedError") {
      throw new Error("No microphone was found. Check that one is connected and not in use by another app.");
    }
    throw new Error(`Could not open the microphone (${name || "unknown error"}).`);
  }

  const mimeType = pickMimeType();
  let recorder: MediaRecorder;
  try {
    recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  } catch {
    /* Some browsers report a type as supported and then refuse to construct. */
    recorder = new MediaRecorder(stream);
  }

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const closed = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      /*
       * Release the microphone immediately.
       *
       * A live track keeps the phone's "recording" indicator on and holds the
       * audio device, which blocks the next attempt — and on Android it can
       * leave the microphone busy for other apps until the page is closed.
       */
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" });
      if (blob.size === 0) {
        reject(new Error("Nothing was recorded. Check that the right microphone is selected."));
        return;
      }
      resolve(blob);
    };
    recorder.onerror = () => {
      stream.getTracks().forEach((t) => t.stop());
      reject(new Error("Recording failed partway through."));
    };
  });

  // Timeslice, so data arrives during the recording rather than only at the
  // end: some Android builds deliver nothing at all from a bare stop().
  recorder.start(250);

  return {
    stop: () => {
      if (recorder.state !== "inactive") recorder.stop();
      return closed;
    },
    cancel: () => {
      if (recorder.state !== "inactive") recorder.stop();
      stream.getTracks().forEach((t) => t.stop());
      /* Swallow the rejection: the caller asked for this one to be dropped. */
      closed.catch(() => {});
    },
  };
}

/**
 * Send recorded audio to the provider and return the transcript.
 *
 * Called from the browser directly. The key goes in the Authorization header to
 * the provider's own host and nowhere else — there is no server of ours in this
 * path, which is what makes bringing your own key safe rather than merely
 * possible.
 */
export async function transcribe(opts: {
  audio: Blob;
  provider: TranscriptionProviderId;
  model: string;
  apiKey: string;
  /** ISO-639-1, e.g. "id". Improves accuracy and latency when supplied. */
  language?: string;
}): Promise<string> {
  const provider = TRANSCRIPTION_PROVIDERS[opts.provider];
  if (!provider) throw new Error("Unknown transcription provider.");

  const key = opts.apiKey.trim();
  if (!key) {
    throw new Error(
      `No ${provider.label} API key. Add one in Settings to dictate through ${provider.label}.`,
    );
  }

  const form = new FormData();
  /*
   * The filename matters: Whisper infers the container from it. "clip.webm"
   * with a real webm body is understood; a filename with no extension makes
   * some gateways reject the request outright.
   */
  const ext = /mp4|m4a/.test(opts.audio.type)
    ? "mp4"
    : /ogg/.test(opts.audio.type)
      ? "ogg"
      : /mpeg|mp3/.test(opts.audio.type)
        ? "mp3"
        : "webm";
  form.append("file", opts.audio, `dictation.${ext}`);
  form.append("model", opts.model || provider.models[0]);
  form.append("response_format", "json");
  if (opts.language) form.append("language", opts.language);

  let res: Response;
  try {
    res = await fetch(`${provider.baseUrl}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
  } catch (err) {
    throw new Error(
      `Could not reach ${provider.label}.\nCheck your connection, and that nothing is blocking ${provider.baseUrl}.\n\n${(err as Error).message}`,
    );
  }

  if (!res.ok) {
    let detail = "";
    try {
      const text = await res.text();
      try {
        const json = JSON.parse(text);
        detail = String(json?.error?.message ?? json?.message ?? "").trim();
      } catch {
        detail = text.trim().slice(0, 200);
      }
    } catch {
      /* the status alone still tells us something */
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `${provider.label} rejected the API key. Check it in Settings — keys are per browser, so it may not have been saved here.`,
      );
    }
    if (res.status === 429) {
      throw new Error(`${provider.label} is rate limiting this key. Wait a moment and try again.`);
    }
    throw new Error(
      detail
        ? `${provider.label} refused the recording: ${detail}`
        : `${provider.label} refused the recording (${res.status}).`,
    );
  }

  const json = await res.json().catch(() => null);
  const text = typeof json?.text === "string" ? json.text.trim() : "";
  if (!text) {
    throw new Error("The recording came back empty. Try speaking a little closer to the microphone.");
  }
  return text;
}
