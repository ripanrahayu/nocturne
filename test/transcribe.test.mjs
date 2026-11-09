/**
 * Dictation by recording and uploading, and the speech-to-text settings behind
 * it.
 *
 * These run against the built module rather than the UI, because most of what
 * can go wrong here is not visual: a wrong endpoint, a missing model, a key sent
 * to the wrong place, or a settings blob written before this feature existed.
 * Those are the failures worth catching, and none of them need a browser.
 */
import {
  DEFAULT_TRANSCRIPTION_PROVIDER,
  TRANSCRIPTION_PROVIDERS,
  recordingSupported,
  startRecording,
  transcribe,
  transcriptionReady,
  transcriptionSettings,
} from "../.test-build/lib/transcribe.js";
import { readFileSync } from "node:fs";

let pass = 0;
const fail = [];
/*
 * Node 24 exposes `navigator` as a getter-only global, so `globalThis.navigator = …`
 * throws. Redefining the property is the only way to stand in a fake one, and it
 * is what the shared harness does too.
 */
const setNav = (v) => Object.defineProperty(globalThis, "navigator", { value: v, configurable: true, writable: true });
const ok = (n, c, d = "") =>
  c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d));

/* ------------------------------------------------------------ settings read */

{
  /*
   * The case that matters most: settings written before dictation existed.
   *
   * Every user who has opened this app before today has a settings blob with no
   * `transcription` key at all. Reading it must not throw and must not produce
   * an undefined provider — a crash on boot for returning users would be a worse
   * bug than anything this feature fixes.
   */
  const old = { providerId: "anthropic", keys: { anthropic: "sk-ant-x" } };
  const cfg = transcriptionSettings(old);
  ok("old settings do not throw", !!cfg);
  ok("old settings default to the cheap provider", cfg.provider === DEFAULT_TRANSCRIPTION_PROVIDER);
  ok("old settings default to off", cfg.enabled === false);
  ok("old settings get a real model, not blank", cfg.model === TRANSCRIPTION_PROVIDERS.groq.models[0]);
  ok("old settings start with no key", cfg.apiKey === "");

  const empty = transcriptionSettings(undefined);
  ok("missing settings do not throw", empty.provider === "groq" && empty.model !== "");

  /* A blank model is what a cleared select produces; it must fall back. */
  const blank = transcriptionSettings({ transcription: { provider: "groq", model: "   " } });
  ok("a blank model falls back to the provider default", blank.model === "whisper-large-v3-turbo");

  /* An unknown provider from a future or corrupted blob must not become a crash. */
  const bogus = transcriptionSettings({ transcription: { provider: "nonsense", model: "x" } });
  ok("an unknown provider falls back rather than leaking through", bogus.provider === "groq");
}

/* ------------------------------------------------------------- readiness */

{
  /*
   * `transcriptionReady` folds three conditions into one answer, so each is
   * checked by holding the other two true.
   */
  const base = { transcription: { enabled: true, provider: "groq", model: "m", language: "id", apiKey: "gsk_x" } };

  const withRecorder = () => {
    globalThis.window = { MediaRecorder: function () {} };
    setNav({ mediaDevices: { getUserMedia: () => {} } });
  };
  const withoutRecorder = () => {
    delete globalThis.window.MediaRecorder;
  };

  withRecorder();
  ok("switched on with a key and a recorder is ready", transcriptionReady(base) === true);
  ok(
    "switched off is not ready even with a key",
    transcriptionReady({ ...base, transcription: { ...base.transcription, enabled: false } }) === false,
  );
  ok(
    "a blank key is not ready",
    transcriptionReady({ ...base, transcription: { ...base.transcription, apiKey: "   " } }) === false,
  );

  withoutRecorder();
  ok("no recorder means not ready, key or not", transcriptionReady(base) === false);
  ok("recordingSupported agrees", recordingSupported() === false);

  delete globalThis.window;
  delete globalThis.navigator;
  ok("a missing window does not throw", recordingSupported() === false);
}

/* ---------------------------------------------------------------- upload */

{
  /** Stand in for fetch, recording what was sent. */
  const installFetch = (impl) => {
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url, init });
      return impl(url, init);
    };
    return calls;
  };

  const jsonResponse = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  /*
   * The heart of the design: the key goes to the provider, not to us.
   *
   * If this ever regressed — someone "simplifying" by proxying through our own
   * server — the whole reason this feature is safe would be gone, and no other
   * test would notice.
   */
  {
    const calls = installFetch(() => jsonResponse({ text: "halo dunia" }));
    const text = await transcribe({
      audio: new Blob(["x"], { type: "audio/webm" }),
      provider: "groq",
      model: "whisper-large-v3-turbo",
      apiKey: "gsk_secret",
      language: "id",
    });

    ok("the transcript is returned", text === "halo dunia");
    ok("the request went to Groq", calls[0].url === "https://api.groq.com/openai/v1/audio/transcriptions");
    ok("the request never went to our own origin", !/nocturne|vercel/i.test(calls[0].url));
    ok(
      "the key is sent as a bearer to the provider",
      calls[0].init.headers.Authorization === "Bearer gsk_secret",
    );

    const form = calls[0].init.body;
    ok("the body is multipart, not JSON", form instanceof FormData);
    ok("the model is sent", form.get("model") === "whisper-large-v3-turbo");
    ok("the language is sent", form.get("language") === "id");
    const file = form.get("file");
    ok("the audio is attached", !!file && file.size > 0);
    /*
     * Whisper infers the container from the filename, so an extensionless blob
     * is rejected by some gateways.
     */
    ok("the audio has an extension", /\.webm$/.test(file.name), file.name);
  }

  /* An ogg recording must not be labelled webm. */
  {
    const calls = installFetch(() => jsonResponse({ text: "ok" }));
    await transcribe({
      audio: new Blob(["x"], { type: "audio/ogg;codecs=opus" }),
      provider: "groq",
      model: "m",
      apiKey: "k",
    });
    ok("an ogg recording is named .ogg", /\.ogg$/.test(calls[0].init.body.get("file").name));
    ok("no language means no language field", calls[0].init.body.get("language") === null);
  }

  /* OpenAI is a different host and must build its own URL. */
  {
    const calls = installFetch(() => jsonResponse({ text: "ok" }));
    await transcribe({
      audio: new Blob(["x"], { type: "audio/webm" }),
      provider: "openai",
      model: "whisper-1",
      apiKey: "sk-x",
    });
    ok("OpenAI uses its own endpoint", calls[0].url === "https://api.openai.com/v1/audio/transcriptions");
    ok("OpenAI gets its own model", calls[0].init.body.get("model") === "whisper-1");
  }

  /* A missing key is caught before any request is made. */
  {
    let called = false;
    globalThis.fetch = async () => {
      called = true;
      return jsonResponse({});
    };
    let msg = "";
    try {
      await transcribe({ audio: new Blob(["x"]), provider: "groq", model: "m", apiKey: "  " });
    } catch (e) {
      msg = e.message;
    }
    ok("a blank key is refused", /No Groq API key/.test(msg), msg);
    ok("a blank key never reaches the network", called === false);
  }

  /* Errors are turned into something a person can act on. */
  {
    let msg = "";
    installFetch(() => jsonResponse({ error: { message: "Invalid API Key" } }, 401));
    try {
      await transcribe({ audio: new Blob(["x"]), provider: "groq", model: "m", apiKey: "bad" });
    } catch (e) {
      msg = e.message;
    }
    ok("a rejected key says the key was rejected", /rejected the API key/.test(msg), msg);
    ok("a rejected key names the provider", /Groq/.test(msg));
  }

  {
    let msg = "";
    installFetch(() => jsonResponse({}, 429));
    try {
      await transcribe({ audio: new Blob(["x"]), provider: "groq", model: "m", apiKey: "k" });
    } catch (e) {
      msg = e.message;
    }
    ok("a rate limit says so", /rate limiting/.test(msg), msg);
  }

  /* A provider's own complaint is passed through rather than swallowed. */
  {
    let msg = "";
    installFetch(() => jsonResponse({ error: { message: "audio too short" } }, 400));
    try {
      await transcribe({ audio: new Blob(["x"]), provider: "groq", model: "m", apiKey: "k" });
    } catch (e) {
      msg = e.message;
    }
    ok("the provider's reason is shown", /audio too short/.test(msg), msg);
  }

  /* Silence returns an empty string, which is not a transcript. */
  {
    let msg = "";
    installFetch(() => jsonResponse({ text: "   " }));
    try {
      await transcribe({ audio: new Blob(["x"]), provider: "groq", model: "m", apiKey: "k" });
    } catch (e) {
      msg = e.message;
    }
    ok("an empty transcript is an error, not an empty message", /came back empty/.test(msg), msg);
  }

  /* A thrown fetch is a connection problem, and must not surface as a stack trace. */
  {
    let msg = "";
    globalThis.fetch = async () => {
      throw new Error("Failed to fetch");
    };
    try {
      await transcribe({ audio: new Blob(["x"]), provider: "groq", model: "m", apiKey: "k" });
    } catch (e) {
      msg = e.message;
    }
    ok("a network failure names the provider", /Could not reach Groq/.test(msg), msg);
    ok("a network failure keeps the cause", /Failed to fetch/.test(msg));
  }
}

/* ------------------------------------------------------------- recording */

{
  /*
   * The failure this message exists for.
   *
   * Android WebView grants the microphone only if the hosting app implements
   * `onPermissionRequest`. When it does not, getUserMedia fails instantly with
   * NotAllowedError and no prompt ever appears — which is indistinguishable from
   * a user refusing unless the message says otherwise. Telling them to check
   * browser permissions would send them somewhere that cannot fix it.
   */
  globalThis.window = { MediaRecorder: function () {} };
  setNav({
    mediaDevices: {
      getUserMedia: async () => {
        const err = new Error("denied");
        err.name = "NotAllowedError";
        throw err;
      },
    },
  });
  let msg = "";
  try {
    await startRecording();
  } catch (e) {
    msg = e.message;
  }
  ok("a refused microphone is explained", /refused with no prompt/.test(msg), msg);
  ok("the explanation points at a route that works", /keyboard/.test(msg));

  /* A phone with no microphone at all is a different sentence. */
  setNav({
    mediaDevices: {
      getUserMedia: async () => {
        const err = new Error("none");
        err.name = "NotFoundError";
        throw err;
      },
    },
  });
  msg = "";
  try {
    await startRecording();
  } catch (e) {
    msg = e.message;
  }
  ok("a missing microphone says so", /No microphone was found/.test(msg), msg);

  /* With no MediaRecorder the refusal happens before any permission prompt. */
  globalThis.window = {};
  msg = "";
  try {
    await startRecording();
  } catch (e) {
    msg = e.message;
  }
  ok("a browser without a recorder is refused clearly", /cannot record audio/.test(msg), msg);
  ok("that message also offers the keyboard route", /keyboard/.test(msg));

  delete globalThis.window;
  delete globalThis.navigator;
}

/* ------------------------------------------------------------------ shape */

/*
 * Every provider's host must be allowed by the Content-Security-Policy.
 *
 * This is not hypothetical: adding Groq as the default without touching
 * connect-src would have left the feature failing with a console error and no
 * visible reason, because the browser refuses the request before it is sent and
 * nothing in the app can tell the difference between that and being offline.
 * The two lists live in different files, so only a test can keep them together.
 */
{
  const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  let csp = "";
  for (const block of vercel.headers ?? []) {
    for (const h of block.headers ?? []) {
      if (h.key === "Content-Security-Policy") csp = h.value;
    }
  }
  const connect = (csp.match(/connect-src[^;]*/) ?? [""])[0];
  ok("a CSP with connect-src exists", connect.length > 0);

  for (const [id, p] of Object.entries(TRANSCRIPTION_PROVIDERS)) {
    const host = new URL(p.baseUrl).host;
    ok(`${id}'s host (${host}) is allowed to connect`, connect.includes(host), connect);
  }
}

{
  ok("there is more than one provider to choose from", Object.keys(TRANSCRIPTION_PROVIDERS).length >= 2);
  ok(
    "Groq is the default",
    DEFAULT_TRANSCRIPTION_PROVIDER === "groq",
    DEFAULT_TRANSCRIPTION_PROVIDER,
  );
  for (const [id, p] of Object.entries(TRANSCRIPTION_PROVIDERS)) {
    ok(`${id} has a label and a model list`, !!p.label && p.models.length > 0);
    ok(`${id} has a reachable base url`, /^https:\/\/[a-z.-]+/.test(p.baseUrl), p.baseUrl);
    ok(`${id} points at a page where a key can be made`, /^https:/.test(p.keyUrl));
    /* Every provider needs a note: the choice is meaningless without one. */
    ok(`${id} explains when to pick it`, p.note.length > 20);
  }
  /*
   * Cheap model first. A default that silently spends nine times more per hour
   * would be a bad default, and this is the only place that ordering is stated.
   */
  ok("Groq leads with the cheap model", TRANSCRIPTION_PROVIDERS.groq.models[0] === "whisper-large-v3-turbo");
}

console.log(`\n${pass}/${pass + fail.length} passed`);
if (fail.length) process.exitCode = 1;
