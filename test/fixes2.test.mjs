import fs from "node:fs";
import { boot, streamReply, storeKeyOf } from "./harness.mjs";

/**
 * The second round of fixes:
 *   1. The model pill must not truncate on a phone
 *   2. Filling the composer from a suggestion or preset must NOT send it
 *   4. The streaming indicator must say something a person can read
 *   5. Auto-titles must stay unique
 * plus: chat search, code copy, token labels.
 */

const SEED = {
  currentId: "c1",
  conversations: [
    {
      id: "c1",
      title: "Explain the architecture",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: {},
      headId: null,
      model: "deepseek-ai/DeepSeek-V4.1-Flash",
      systemPrompt: "",
      pinned: false,
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
    },
    {
      id: "c2",
      title: "Hi",
      createdAt: Date.now() - 60_000,
      updatedAt: Date.now() - 60_000,
      messages: {},
      headId: null,
      model: "deepseek-ai/DeepSeek-V4.1-Flash",
      systemPrompt: "",
      pinned: false,
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
    },
  ],
  presets: [],
  settings: {
    providerId: "river",
    /*
     * A key has to be present or the app never sends and the streaming
     * indicator these tests are about can never appear. The route handler
     * answers before any real network call, so the value is never used.
     */
    keys: { river: "test-key" },
    customBaseUrl: "",
    customModel: "",
    systemPrompt: "",
    temperature: 1,
    maxTokens: 16000,
    historyLimit: 20,
    streaming: true,
  },
};

const SESSION = {
  access_token: "test-token",
  refresh_token: "refresh",
  expires_at: Date.now() + 3_600_000,
  user: { id: "u1", email: "ripanrahayu02@gmail.com" },
};

const slowReply = async (href) => {
  if (!href.includes("/api/river")) return null;
  const enc = new TextEncoder();
  const body = new ReadableStream({
    async start(c) {
      for (const word of ["One", "two", "three", "four", "five"]) {
        c.enqueue(enc.encode(`data: {"choices":[{"delta":{"content":" ${word}"}}]}\n\n`));
        await new Promise((r) => setTimeout(r, 400));
      }
      c.enqueue(enc.encode("data: [DONE]\n\n"));
      c.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
};

const t = await boot({ respond: streamReply(["ok"]), route: slowReply, storage: SEED, session: SESSION });
const { ok } = t;
await t.wait(600);
const w = t.dom.window;
const doc = w.document;

/* ------------------ 1. the model name fits on a phone ------------------- */

// jsdom has no layout, so the phone breakpoint is requested at boot: the app
// reads the media query once, and a resize afterwards never reaches it.
const phone = await boot({
  respond: streamReply(["ok"]),
  route: slowReply,
  storage: SEED,
  session: SESSION,
  narrow: true,
});
await phone.wait(600);
/* The label now lives on the composer trigger, not in a top-bar select. */
const phoneLabel =
  phone.dom.window.document.querySelector(".model-trigger-name")?.textContent ?? "";

ok("a narrow screen gets a short label", phoneLabel.length > 0 && phoneLabel.length < 24, phoneLabel);
ok("the short label still identifies the model", /V4\.1/.test(phoneLabel), phoneLabel);
ok("it is not truncated with an ellipsis", !/…/.test(phoneLabel), phoneLabel);

const wideLabel = doc.querySelector(".model-trigger-name")?.textContent ?? "";
ok("a wide screen keeps a readable name", /V4\.1|Flash/.test(wideLabel), wideLabel);

/* ------------ 2. filling the composer must not send it ----------------- */

// The suggestion cards only exist on an empty conversation, and the count below
// only means anything once nothing else is in flight.
await t.wait(2500);
t.type("");
const starter = doc.querySelector(".starter");
const before = t.calls.length;
starter.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
await t.wait(900);

const ta = doc.querySelector(".composer textarea");
ok("a suggestion fills the composer", (ta.value ?? "").length > 0, ta.value?.slice(0, 30));
ok("it does not send anything", t.calls.length === before, `calls ${before} → ${t.calls.length}`);

const stored = JSON.parse(w.localStorage.getItem(storeKeyOf(w)) || "{}");
const msgCount = Object.values(stored.conversations?.[0]?.messages ?? {}).length;
ok("no message is created", msgCount === 0, String(msgCount));
ok("the composer takes focus so the draft is obvious", doc.activeElement === ta);

/* ------------------- 4. the streaming indicator is clear ---------------- */

doc.querySelector(".composer textarea").value = "";
t.type("count for me");
t.click(doc.querySelector(".composer .send-btn"));
await t.wait(700);

const live = doc.querySelector(".reply-clock.live");
ok("a live indicator appears while answering", !!live);
const liveText = live?.textContent ?? "";
ok("it says what it is doing", /Answering/.test(liveText), liveText);
ok("it does not show a bare ambiguous number", !/^Answering…\s*\d+\s*$/.test(liveText.trim()), liveText);

// The word count proves text is arriving, which the timer alone could not.
await t.wait(700);
const later = doc.querySelector(".reply-clock.live")?.textContent ?? "";
ok("it counts the words arriving", /word/.test(later), JSON.stringify(later));

/* ------------- 5. auto-titles must not collide ------------------------- */

const storeSrc = fs.readFileSync(new URL("../src/lib/store.ts", import.meta.url), "utf8");
ok("auto-titles go through a uniqueness check", /uniqueTitle\(/.test(storeSrc));
ok("only a collision gets a suffix", /\(\$\{n\}\)/.test(storeSrc));

// Exercise the same rule through the real module.
const { uniqueTitle } = await import("../.test-build/store-unique.mjs").catch(() => ({}));
if (uniqueTitle) {
  const existing = [
    { id: "a", title: "Hi" },
    { id: "b", title: "Hi (2)" },
  ];
  ok("a colliding title is numbered", uniqueTitle(existing, "Hi") === "Hi (3)", uniqueTitle(existing, "Hi"));
  ok("a free title is untouched", uniqueTitle(existing, "Explain the architecture") === "Explain the architecture");
}

/* -------------------------- chat search -------------------------------- */

const dashTab2 = [...doc.querySelectorAll(".tabbar-btn")].find((b) => /Dashboard/.test(b.textContent));
t.click(dashTab2);
await t.wait(300);
const search = doc.querySelector(".dash-search input");
ok("the dashboard has a search box", !!search);

t.setInput(search, "architecture");
await t.wait(400);
const visibleTitles = [...doc.querySelectorAll(".dash-row-title")].map(
  (e) => e.textContent ?? "",
);
ok(
  "search narrows the list",
  visibleTitles.some((v) => /architecture/i.test(v)) && !visibleTitles.some((v) => /^Hi$/.test(v.trim())),
  visibleTitles.join(" | ").slice(0, 80),
);

t.setInput(search, "zzzznotathing");
await t.wait(400);
ok("an empty result says so", !!doc.querySelector(".dash-empty"));

/* ------------------------ code copy button ----------------------------- */

const md = fs.readFileSync(new URL("../src/lib/markdown.tsx", import.meta.url), "utf8");
ok("code blocks get a copy button", /code-copy/.test(md));
ok("copy reports success", /setCopied\(true\)/.test(md));
ok("the language is labelled", /code-lang/.test(md));

/* ---------------------- token labels are spelled out ------------------- */

const mv = fs.readFileSync(new URL("../src/components/MessageView.tsx", import.meta.url), "utf8");
ok("input tokens are labelled", /in<\/span>/.test(mv) || /t\("msg\.tokIn"\)/.test(mv));
ok("output tokens are labelled", /out<\/span>/.test(mv) || /t\("msg\.tokOut"\)/.test(mv));
ok("the cryptic arrows are gone", !/formatTokens\(usage\.inputTokens\)\}↑/.test(mv));

/* ------------------------ stop while streaming ------------------------- */

const composerSrc = fs.readFileSync(new URL("../src/components/Composer.tsx", import.meta.url), "utf8");
ok("a stop control exists", /onStop/.test(composerSrc));

/* ------------------------------- report -------------------------------- */

for (const c of t.checks) {
  console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name}${!c.pass && c.extra ? `  (${c.extra})` : ""}`);
}
const passed = t.checks.filter((c) => c.pass).length;
console.log(`\nfixes2: ${passed}/${t.checks.length} passed`);
process.exit(passed === t.checks.length ? 0 : 1);
