import fs from "node:fs";
import { boot } from "./harness.mjs";

/**
 * Round 14, from the v14 review.
 *
 * Two of these are the kind of bug that survives several "fixes": the
 * microphone, and the language of the answer. Both looked fixed from inside the
 * code and both were still broken on the phone. What is new here is that the
 * language rule is now checked by reading the request that actually leaves,
 * rather than the expression that was supposed to build it.
 */

let pass = 0;
const fail = [];
const ok = (n, c, d = "") => (c ? (pass++, console.log("PASS ", n)) : (fail.push(n), console.log("FAIL ", n, d)));
const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/* ============================ performance =============================== */

{
  const c = src("src/components/Composer.tsx");
  /*
   * The draft was App state, so every keystroke re-rendered the sidebar, every
   * message, every highlighted block and every artifact iframe. That is the
   * whole of "typing feels slow".
   */
  ok("the draft lives in the composer", /const \[text, setTextValue\] = useState<string>/.test(c));
  ok("it is no longer required from App", /  draft\?: string;/.test(c));
  ok("the token count is debounced", /const id = setTimeout\(\(\) => \{[\s\S]{0,200}?\}, 300\);/.test(c));

  const app = src("src/App.tsx");
  /* App keeps a *seed* only — it is not what the textarea renders. */
  ok("the textarea renders the local copy", /value=\{text\}/.test(c));
  /* Memo is worthless behind an inline arrow prop. */
  ok("branch callbacks are stable", /const onSwitchBranch = useCallback\(/.test(app));
  ok("speak callback is stable", /const onSpeakMessage = useCallback\(/.test(app));
  ok("save callback is stable", /const onSaveMessage = useCallback\(/.test(app));
  ok("MessageView is memoised", /export const MessageView = memo\(MessageViewInner\)/.test(src("src/components/MessageView.tsx")));
  ok("Markdown is memoised", /export const Markdown = memo\(/.test(src("src/lib/markdown.tsx")));
  ok("highlighting is memoised per block", /const tokens = useMemo\(\(\) => tokenize\(code, lang\), \[code, lang\]\)/.test(src("src/lib/markdown.tsx")));

  /* The artifact panel keeps its iframe instead of rebuilding it. */
  ok("the artifact panel stays mounted", /artifacts-holder/.test(app));
  ok("its holder is hidden when closed", /\.artifacts-holder\[hidden\]/.test(src("src/refresh.css")));
}

/* ============================== the mic ================================= */

{
  const d = src("src/lib/dictation.ts");
  /*
   * A probe page exists because four fixes were made by reading this file and
   * all four were wrong guesses. The probe reports what the engine actually
   * emits, with no app code in the way.
   */
  const probe = src("public/mic-check.html");
  ok("a mic probe page exists", probe.includes("SpeechRecognition"));
  ok("it logs every event", ["onstart", "onaudiostart", "onresult", "onerror", "onend"].every((e) => probe.includes(e)));
  ok("it shows the transcript", /heardEl\.textContent/.test(probe));
  ok("it reports the permission state", /permissions\.query/.test(probe));
  /* The app must keep what it heard even when nothing is marked final. */
  ok("an unfinalised phrase is delivered", /const loose = heardWhole\.current;/.test(d));
}

/* ========================= the artifact button ========================== */

{
  const app = src("src/App.tsx");
  /*
   * The button is derived from the conversation, not from panel state, so
   * opening, closing, scrolling or switching chats cannot make it disappear
   * while artifacts still exist in that chat.
   */
  ok("the button follows the conversation", /\{artifacts\.length > 0 && \(/.test(app));
  ok("artifact blocks come from the thread", /\[thread, streamId\],/.test(app));

  const md = src("src/lib/markdown.tsx");
  /* During a stream the closing fence has not arrived yet. */
  ok("an open fence counts as a block", /\$\//.test(md) && /open|unclosed|provisional/i.test(md));
}

/* =============================== top bar ================================ */

{
  const app = src("src/App.tsx");
  ok("the top bar names the app", /className="topbar-wordmark"/.test(app));
  ok("it shows the N mark", /className="topbar-mark"/.test(app));
  ok("the wordmark is centred", /position: absolute;[\s\S]{0,80}?left: 50%;/.test(src("src/styles.css")));
  ok("it does not eat clicks", /pointer-events: none;/.test(src("src/styles.css")));
}

/* ============================= custom models ============================ */

{
  const m = src("src/lib/models.ts");
  ok("models are read from the provider", /\/v1\/models/.test(m));
  ok("Anthropic is asked with the browser header", /anthropic-dangerous-direct-browser-access/.test(m));
  ok("the River list goes through the proxy", /\/api\/river-models/.test(m));
  ok("Ollama uses its tags endpoint", /\/api\/tags/.test(m));
  /* Embedding and audio endpoints would flood the picker. */
  ok("non-chat models are filtered", /embed\|whisper\|tts/.test(m));
  ok("a refused key is reported distinctly", /error: "unauthorized"/.test(m));

  const sheet = src("src/components/ModelSheet.tsx");
  ok("a custom id can be typed", /model-custom-input/.test(sheet));
  ok("discovered models are merged", /\[\.\.\.models, \.\.\.discovered\.filter/.test(sheet));
  /*
   * A useState below an early return is a crash waiting for the closed case.
   */
  const sheetBody = sheet.slice(sheet.indexOf("export function ModelSheet"));
  ok("no hook is declared after the early return", !/const \[.*\] = useState/.test(sheetBody.slice(sheetBody.indexOf("if (!open) return null"))));

  const api = src("api/river-models.js");
  /*
   * It verifies the token with a plain fetch to /auth/v1/user, not the Supabase
   * SDK — that package is not installed for the serverless runtime, and
   * importing it made every call fail with FUNCTION_INVOCATION_FAILED.
   */
  ok(
    "the proxy requires a session",
    /unauthorized/.test(api) && /auth\/v1\/user/.test(api),
  );
  ok("it does not import the supabase sdk", !/from ["']@supabase/.test(api));
  ok("it keeps the allowlist", /RIVER_ALLOWED_EMAILS/.test(api));
  ok("it caches the list", /CACHE_MS/.test(api));
  ok("it never returns the key", !/river_key|riverKey.*res\.end/.test(api));
}

/* =========================== answer language ============================ */

{
  const app = src("src/App.tsx");
  /*
   * The old rule replaced the language instruction with the user's own system
   * prompt, so any custom prompt silently freed the model to answer in
   * whatever language it liked.
   */
  const lang = app.slice(app.indexOf("const language ="), app.indexOf("const artifactRules"));
  ok("the Indonesian rule is mandatory", /ATURAN BAHASA \(WAJIB/.test(lang));
  ok("it names code explanations", /penjelasan kode/.test(lang));
  ok("it allows English terms inside Indonesian", /istilah teknis/.test(lang));
  ok("an English rule exists too", /LANGUAGE RULE \(MANDATORY/.test(lang));
  ok("the custom prompt does not replace it", !/ownPrompt\.trim\(\)\s*\?\s*ownPrompt/.test(app));
  ok("the custom prompt is sent alongside", /\[[\s\S]{0,120}?ownPrompt,[\s\S]{0,200}?language,/.test(app));
}

{
  /* The rule must actually reach the request, not just be built. */
  const SESSION = {
    access_token: "t",
    refresh_token: "r",
    expires_at: Date.now() + 3_600_000,
    user: { id: "u1", email: "ripanahayu02@gmail.com" },
  };
  const STORE = {
    currentId: "c1",
    conversations: [
      {
        id: "c1", title: "T", createdAt: Date.now(), updatedAt: Date.now(),
        messages: {}, headId: null, model: "deepseek-ai/DeepSeek-V4.1-Flash",
        systemPrompt: "Kamu adalah asisten koding.", pinned: false, usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
      },
    ],
    presets: [], saved: [],
    settings: { providerId: "river", keys: {}, customBaseUrl: "", customModel: "", systemPrompt: "", temperature: 1, maxTokens: 4096, historyLimit: 20, streaming: true, fontScale: 1 },
  };
  let sent = null;
  const reply = async (href, init) => {
    if (!href.includes("/api/river")) return null;
    try { sent = JSON.parse(init.body); } catch { sent = null; }
    const enc = new TextEncoder();
    return new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'));
          c.enqueue(enc.encode("data: [DONE]\n\n"));
          c.close();
        },
      }),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  };

  /*
   * Exercised through the window, not the store: the language is module state
   * with no exported reset, and driving the settings UI to change it would be
   * testing the settings screen, not the prompt.
   */
  /*
   * `lang: "id"` has to be seeded before boot, not set through setLang()
   * afterwards: the imported i18n module is a second copy with its own state,
   * so setLang on it never reached the app.
   */
  const t = await boot({
    respond: reply, route: reply, storage: STORE, session: SESSION, narrow: true, lang: "id",
  });
  await t.wait(400);
  ok("the language is Indonesian", t.dom.window.localStorage.getItem("nocturne.lang.v1") === "id");

  const doc0 = t.dom.window.document;
  const ta0 = doc0.querySelector(".composer textarea");
  Object.getOwnPropertyDescriptor(t.dom.window.HTMLTextAreaElement.prototype, "value").set.call(ta0, "halo");
  ta0.dispatchEvent(new t.dom.window.Event("input", { bubbles: true }));
  await t.wait(80);
  doc0.querySelector(".send-btn")?.click();
  await t.wait(1200);

  const sys = String(
    sent?.system ??
      (sent?.messages ?? []).filter((m) => m.role === "system").map((m) => m.content).join("\n"),
  );
  ok("a request was actually made", !!sent);
  ok("the language rule is in the request", /ATURAN BAHASA \(WAJIB/.test(sys));
  ok("the custom prompt is in the request", /asisten koding/.test(sys));
  console.log("   system prompt:", JSON.stringify(sys).slice(0, 300));
  ok("the answer-language rule comes last", sys.indexOf("ATURAN BAHASA") > sys.indexOf("asisten koding"));
  /* Reading is one thing; typing into the box must not disturb anyone else. */
  ok("typing does not add messages", doc0.querySelectorAll(".msg").length === 2);
}

console.log(`\nround14: ${pass}/${pass + fail.length} passed`);
if (fail.length) process.exit(1);
